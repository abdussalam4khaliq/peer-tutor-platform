import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import PageShell from "@/components/page-shell";
import ActionButton from "@/components/action-button";
import { formatDateTime } from "@/lib/format";

export const metadata = { title: "Email students | Coursemate" };

// each database function checks that the caller is an admin
async function send(formData) {
  "use server";
  const supabase = await createClient();
  const test = formData.get("mode") !== "all";
  if (!test && formData.get("sure") !== "on") redirect("/admin/emails?note=Tick the box before sending to everyone.");
  const { error } = await supabase.rpc("admin_queue_campaign", { p_subject: formData.get("subject"), p_body: formData.get("body"), p_test: test });
  // keep what was typed after a test, so it can be sent on
  const draft = new URLSearchParams({ subject: formData.get("subject"), body: test ? formData.get("body") : "" });
  const note = error ? error.message : test ? "Test queued. It arrives within 5 minutes." : "Queued. It sends in batches.";
  redirect(`/admin/emails?note=${encodeURIComponent(note)}${test || error ? `&${draft}` : ""}`);
}

async function cancel(formData) {
  "use server";
  const supabase = await createClient();
  await supabase.rpc("admin_cancel_campaign", { p_id: formData.get("id") });
  revalidatePath("/admin/emails");
}

export default async function EmailsPage({ searchParams }) {
  const { note, subject = "", body = "" } = await searchParams;
  const supabase = await createClient();
  const { data: campaigns, error } = await supabase.rpc("admin_campaigns");
  if (error) redirect("/dashboard");
  return (
    <PageShell>
      <h1>Email students</h1>
      {note && <p role="status">{note}</p>}
      <form action={send} className="card">
        <label>Subject <input name="subject" required minLength={3} maxLength={150} defaultValue={subject} /></label>
        <label>Message <textarea name="body" required minLength={10} maxLength={5000} rows={10} style={{ width: "100%" }} defaultValue={body} /></label>
        <button className="btn btn-sm btn-outline" name="mode" value="test">Send a test to me</button>
        <label><input type="checkbox" name="sure" style={{ width: "auto" }} /> I have checked the test and want to email everyone</label>
        <button className="btn btn-sm" name="mode" value="all">Send to all</button>
      </form>
      {campaigns.map((c) => (
        <div key={c.id} className="card">
          <p><strong>{c.subject}</strong>{c.is_test && " (test)"}<br /><small>{formatDateTime(c.created_at)} · {c.sent} sent · {c.waiting} waiting · {c.failed} failed</small></p>
          {c.waiting > 0 && (
            <form action={cancel}>
              <input type="hidden" name="id" value={c.id} />
              <ActionButton>Stop sending</ActionButton>
            </form>
          )}
        </div>
      ))}
    </PageShell>
  );
}
