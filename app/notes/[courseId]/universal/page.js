"use client";
import { useCallback, useEffect, useState } from "react";
import WrongLinkButton from "@/components/wrong-link-button";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

function Compose({ label, onSend }) {
  const [text, setText] = useState("");
  return (
    <div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder={label} maxLength={2000} rows={2} style={{ width: "100%" }} />
      <button className="btn btn-sm" style={{ margin: "6px 0 12px" }} disabled={text.trim().length < 3} onClick={async () => { if (await onSend(text)) setText(""); }}>{label}</button>
    </div>
  );
}

export default function ForumPage() {
  const { courseId } = useParams();
  const [posts, setPosts] = useState(null);
  const [premium, setPremium] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await createClient().rpc("universal_list", { p_course: courseId });
    if (error) setError(error.message);
    else { setPosts(data.posts); setPremium(data.premium); }
  }, [courseId]);
  useEffect(() => { load(); }, [load]);

  async function call(fn, args) {
    setError("");
    const { error } = await createClient().rpc(fn, args);
    if (error) { setError(error.message); return false; }
    await load();
    return true;
  }

  const send = (parent) => (body) => call("universal_post", { p_course: courseId, p_body: body, p_parent: parent });

  const post = (p) => (
    <div>
      <p style={{ whiteSpace: "pre-wrap", margin: "8px 0 4px" }}>{p.body}</p>
      <small style={{ color: "var(--ink-600)" }}>
        {p.name} · {p.school} · {new Date(p.created_at).toLocaleString()}{" "}
        <button className="btn btn-sm btn-outline" onClick={() => call("universal_report", { p_post: p.id })}>Report</button>{" "}
        {p.can_delete && <button className="btn btn-sm btn-outline" onClick={() => window.confirm("Delete this post?") && call("universal_delete", { p_post: p.id })}>Delete</button>}
      </small>
    </div>
  );

  return (
    <>
      <p><a href={`/notes/${courseId}`}>← Back to notes</a></p>
      <h1>All-schools forum</h1>
      {premium && <WrongLinkButton courseId={courseId} />}
      {posts && !premium && <p className="lede-sm">You can read everything and ask one question a week. <a href={`/premium?course=${courseId}`}>Get Premium</a> to reply and ask freely.</p>}
      {error && <p role="alert">{error}</p>}
      {!posts && !error && <p>Loading…</p>}
      {posts && (
        <>
          <Compose label="Ask a question" onSend={send(null)} />
          {posts.filter((p) => !p.parent_id).map((q) => (
            <article key={q.id} className="card">
              {post(q)}
              <div style={{ marginTop: 12, paddingLeft: 14, borderLeft: "2px solid var(--rule)" }}>
                {posts.filter((r) => r.parent_id === q.id).reverse().map((r) => <div key={r.id}>{post(r)}</div>)}
                {premium && <Compose label="Reply" onSend={send(q.id)} />}
              </div>
            </article>
          ))}
        </>
      )}
    </>
  );
}
