import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createClient } from "@/lib/supabase/server";
import PageShell from "@/components/page-shell";
import ActionButton from "@/components/action-button";
import { formatDateTime } from "@/lib/format";

export const metadata = { title: "Forum and voice reports | Coursemate" };

// the database function re-checks that the caller is an admin, and runs before any file is touched
async function resolve(formData) {
  "use server";
  const supabase = await createClient();
  const kind = formData.get("kind");
  const id = formData.get("id");
  const remove = formData.get("remove") === "true";
  const { error } = await supabase.rpc("admin_resolve_content", { p_kind: kind, p_id: id, p_remove: remove });
  if (error) console.error("admin_resolve_content", error.message);
  else if (kind === "voice") {
    const bucket = getCloudflareContext().env.VOICE;
    await bucket.delete(remove ? [`voice/${id}`, `keep/${id}`] : [`keep/${id}`]);
  }
  revalidatePath("/admin/content-reports");
}

function Actions({ kind, id }) {
  return (
    <div className="action-row">
      {[["false", "Keep it"], ["true", "Remove"]].map(([remove, label]) => (
        <form key={label} action={resolve}>
          <input type="hidden" name="kind" value={kind} />
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="remove" value={remove} />
          <ActionButton className={`btn btn-sm ${remove === "true" ? "btn-danger" : "btn-outline"}`}>{label}</ActionButton>
        </form>
      ))}
    </div>
  );
}

export default async function ContentReportsPage() {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_content_reports");
  if (error) redirect("/dashboard");

  return (
    <PageShell>
      <h1>Forum and voice reports</h1>
      <p className="lede-sm">Keep it clears the report. Remove deletes the item for good.</p>

      <h2>Forum posts</h2>
      {data.posts.length === 0 && <p>Nothing reported.</p>}
      {data.posts.map((p) => (
        <div key={p.id} className="card">
          <p style={{ whiteSpace: "pre-wrap" }}>{p.body}</p>
          <p><small>{p.name} · {p.course} · {formatDateTime(p.at)} · {p.reports} report{p.reports === 1 ? "" : "s"}</small></p>
          <Actions kind="post" id={p.id} />
        </div>
      ))}

      <h2>All-schools forum</h2>
      {!data.shared?.length && <p>Nothing reported.</p>}
      {(data.shared || []).map((p) => (
        <div key={p.id} className="card">
          <p style={{ whiteSpace: "pre-wrap" }}>{p.body}</p>
          <p><small>{p.name} · {p.course} · {formatDateTime(p.at)}</small></p>
          <Actions kind="shared" id={p.id} />
        </div>
      ))}

      <h2>Voice notes</h2>
      {data.voice.length === 0 && <p>Nothing reported.</p>}
      {data.voice.map((n) => (
        <div key={n.id} className="card">
          <p><small>{n.name} · {n.group} · {formatDateTime(n.at)}</small></p>
          <audio controls preload="none" src={`/api/voice?id=${n.id}`} style={{ display: "block", maxWidth: "100%", marginBottom: 8 }} />
          <Actions kind="voice" id={n.id} />
        </div>
      ))}
    </PageShell>
  );
}
