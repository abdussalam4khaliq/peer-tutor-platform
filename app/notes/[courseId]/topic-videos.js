"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// YouTube links that classmates added under a topic. A video only loads when you tap it, so it
// doesn't use your data until you want it.
export default function TopicVideos({ topicId, videos, userId }) {
  const router = useRouter();
  const supabase = createClient();

  const [playing, setPlaying] = useState(null);
  const [adding, setAdding] = useState(false);
  const [url, setUrl] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [reported, setReported] = useState([]);

  async function add(e) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc("add_topic_video", { p_topic: topicId, p_url: url, p_title: title });
    setBusy(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setUrl("");
    setTitle("");
    setAdding(false);
    router.refresh();
  }

  async function remove(id) {
    if (!window.confirm("Remove this video?")) return;
    await supabase.rpc("delete_my_video", { p_video: id });
    router.refresh();
  }

  async function report(id) {
    const reason = window.prompt("What is wrong with this video? (for example: not related to this topic)");
    if (!reason || reason.trim().length < 3) return;
    const { error: insertError } = await supabase.from("content_reports").insert({
      reporter_id: userId,
      target_type: "video",
      target_id: id,
      reason: reason.trim().slice(0, 300),
    });
    if (insertError) {
      setError(insertError.code === "23505" ? "You already reported this video." : "Sorry, we couldn't send your report.");
      return;
    }
    setReported((r) => [...r, id]);
  }

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <p style={{ margin: "0 0 6px", fontWeight: 600 }}>Videos</p>

      {videos.length === 0 && (
        <p style={{ margin: "0 0 10px", fontSize: 14 }}>
          No videos yet. Found a good YouTube video that explains this topic? Add it for your classmates.
        </p>
      )}

      {videos.map((v) => (
        <div key={v.id} style={{ margin: "8px 0" }}>
          {playing === v.id ? (
            <div style={{ position: "relative", paddingTop: "56.25%", borderRadius: 8, overflow: "hidden" }}>
              <iframe
                src={`https://www.youtube-nocookie.com/embed/${v.youtube_id}?autoplay=1`}
                title={v.title}
                style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", border: 0 }}
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            </div>
          ) : (
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setPlaying(v.id)}>
              ▶ Watch: {v.title}
            </button>
          )}
          <div style={{ marginTop: 4, fontSize: 13, display: "flex", gap: 12 }}>
            {playing === v.id && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => setPlaying(null)}>
                Close video
              </button>
            )}
            {reported.includes(v.id) ? (
              <span style={{ color: "var(--moss)" }}>Thanks, reported.</span>
            ) : (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => report(v.id)}>
                Report
              </button>
            )}
            {v.added_by === userId && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => remove(v.id)}>
                Remove
              </button>
            )}
          </div>
        </div>
      ))}

      {!adding ? (
        <button type="button" className="btn btn-sm" onClick={() => setAdding(true)}>
          Add a video
        </button>
      ) : (
        <form onSubmit={add} style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
          <input placeholder="YouTube link" value={url} onChange={(e) => setUrl(e.target.value)} required />
          <input
            placeholder="Short title, e.g. Newton's laws explained"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={120}
            required
          />
          <div style={{ display: "flex", gap: 8 }}>
            <button type="submit" className="btn btn-sm" disabled={busy}>
              {busy ? "Adding..." : "Add video"}
            </button>
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setAdding(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      )}
      {error && <p style={{ color: "red", fontSize: 14, margin: "8px 0 0" }}>{error}</p>}
    </div>
  );
}
