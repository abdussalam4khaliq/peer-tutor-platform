import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import PageShell from "@/components/page-shell";
import ActionButton from "@/components/action-button";

// the database function checks that the caller is an admin
async function decide(formData) {
  "use server";
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_paper_decide", { p_id: formData.get("id"), p_approve: formData.get("approve") === "true" });
  if (error) console.error("admin_paper_decide", error.message);
  revalidatePath("/admin/past-papers");
}

export default async function PastPapersAdmin() {
  const supabase = await createClient();
  const { data: papers, error } = await supabase.rpc("admin_papers");
  if (error) redirect("/dashboard"); // only admins get past this, so the file links below are safe
  const admin = createAdminClient();
  const links = await Promise.all(papers.map((p) => admin.storage.from("note-uploads").createSignedUrl(p.path, 3600)));

  return (
    <PageShell>
      <h1>Past papers to approve</h1>
      {papers.length === 0 && <p>Nothing waiting.</p>}
      {papers.map((p, i) => (
        <div key={p.id} className="card">
          <p><strong>{p.course} · {p.year}</strong> · <a href={links[i].data?.signedUrl} target="_blank" rel="noopener noreferrer">View the file</a></p>
          <details>
            <summary>{p.questions.length} questions</summary>
            {p.questions.map((q, n) => <p key={n}>{n + 1}. {q.question}<br /><small>Answer: {q.options ? q.options[q.answer] : q.answer}</small></p>)}
          </details>
          {[["true", "Approve"], ["false", "Reject"]].map(([approve, label]) => (
            <form key={label} action={decide} style={{ display: "inline-block", marginRight: 8 }}>
              <input type="hidden" name="id" value={p.id} />
              <input type="hidden" name="approve" value={approve} />
              <ActionButton>{label}</ActionButton>
            </form>
          ))}
        </div>
      ))}
    </PageShell>
  );
}
