// Makes a one-time sign-in link for someone HR has approved for the employee portal.
// HR sends the link themselves, so this works without setting up an email service.
// Self-contained (no _shared import) so it can be pasted into the Supabase dashboard.

import { createClient } from "jsr:@supabase/supabase-js@2";

const ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "https://carrigon.com,https://www.carrigon.com,http://localhost:3000")
  .split(",").map((s) => s.trim()).filter(Boolean);

Deno.serve(async (req) => {
  const origin = req.headers.get("Origin") ?? "";
  const headers = {
    "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  };
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  if (req.method !== "POST") return reply({ error: "Use POST." }, 405);

  // The database decides who counts as HR, using the caller's own login.
  const caller = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: isHr, error: hrError } = await caller.rpc("is_hr");
  if (hrError || isHr !== true) return reply({ error: "Not authorized." }, 403);

  const body = await req.json().catch(() => ({}));
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: access, error } = await db.from("hr_portal_access").select("id, email").eq("id", String(body.id ?? "")).maybeSingle();
  if (error || !access) return reply({ error: "Give this person access first." }, 404);

  // A link signs in as that person, so never make one for an admin's login.
  const { data: admins, error: adminError } = await db.from("admin_users").select("email");
  if (adminError) return reply({ error: "Could not check the admin list." }, 500);
  if (admins.some((a) => a.email.toLowerCase() === access.email)) {
    return reply({ error: "This person already has an admin login. They use the same email and password on the employee page." }, 409);
  }

  const { error: createError } = await db.auth.admin.createUser({ email: access.email, email_confirm: true });
  if (createError && createError.code !== "email_exists") return reply({ error: createError.message }, 400);
  const { data: link, error: linkError } = await db.auth.admin.generateLink({ type: "recovery", email: access.email });
  if (linkError) return reply({ error: linkError.message }, 400);

  const { data: who } = await caller.auth.getUser((req.headers.get("Authorization") ?? "").replace(/^Bearer /i, ""));
  const { error: logError } = await db.from("hr_audit").insert({
    who: who.user?.email?.toLowerCase(), table_name: "hr_portal_access", row_id: access.id, action: "sign-in link", after: { email: access.email },
  });
  if (logError) return reply({ error: "Could not record this in the change history." }, 500);
  return reply({ token: link.properties.hashed_token });
});
