// Sends queued campaign emails through Resend, under a daily cap. Deploy with JWT verification OFF.
import { createClient } from "npm:@supabase/supabase-js@2";
declare const Deno: any;
const db = createClient(Deno.env.get("SUPABASE_URL"), Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
const SITE = "https://virtualcoursemate.com.ng";
const escape = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const toHtml = (body: string, out: string) =>
  `<div style="font-family:Arial,sans-serif;font-size:16px;line-height:1.5;max-width:560px">` +
  escape(body).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>').split(/\n{2,}/).map((p) => `<p>${p.replace(/\n/g, "<br>")}</p>`).join("") +
  `<p style="font-size:12px;color:#666">You get this because you have a Coursemate account. <a href="${out}">Unsubscribe</a></p></div>`;

Deno.serve(async (req: Request) => {
  const secret = Deno.env.get("NOTE_WORKER_SECRET");
  if (!secret || req.headers.get("x-worker-secret") !== secret) return new Response("Forbidden", { status: 403 });
  const key = Deno.env.get("RESEND_API_KEY"), from = Deno.env.get("EMAIL_FROM");
  if (!key || !from) return new Response("RESEND_API_KEY or EMAIL_FROM not set", { status: 500 });
  const { data: batch, error } = await db.rpc("claim_campaign_emails", { p_cap: Number(Deno.env.get("EMAIL_DAILY_CAP") ?? "50") });
  if (error) return new Response(error.message, { status: 500 });
  if (!batch?.length) return new Response("nothing");

  const res = await fetch("https://api.resend.com/emails/batch", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(batch.map((m: any) => {
      const out = `${SITE}/unsubscribe?t=${m.token}`;
      return { from, to: [m.email], subject: m.subject, html: toHtml(m.body, out), text: `${m.body}\n\nUnsubscribe: ${out}`, headers: { "List-Unsubscribe": `<${out}>` } };
    })),
  });
  // rate limited: try again later. Other errors are marked failed, so nobody gets the same email twice.
  const status = res.ok ? "sent" : res.status === 429 ? "pending" : "failed";
  if (!res.ok) console.error("send-campaign", res.status, (await res.text()).slice(0, 300));
  for (const m of batch) {
    await db.from("email_sends").update({ status, sent_at: res.ok ? new Date().toISOString() : null }).eq("campaign_id", m.campaign_id).eq("profile_id", m.profile_id);
  }
  return new Response(`${status} ${batch.length}`);
});
