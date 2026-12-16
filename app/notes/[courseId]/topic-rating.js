"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// Same look as the rating widget on tutor topics, but it rates a school note topic.
export default function TopicRating({ topicId, avgRating, ratingCount, myRating }) {
  const router = useRouter();
  const supabase = createClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function rate(stars) {
    setError(null);
    setBusy(true);
    const { error: rpcError } = await supabase.rpc("rate_school_topic", { p_topic: topicId, p_stars: stars });
    setBusy(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    router.refresh();
  }

  return (
    <div style={{ marginTop: 8 }}>
      <span style={{ fontSize: 13, color: "var(--ink-600)" }}>
        {ratingCount > 0
          ? `${Number(avgRating).toFixed(1)}★ (${ratingCount} rating${ratingCount === 1 ? "" : "s"})`
          : "No ratings yet"}
      </span>

      {myRating ? (
        <span style={{ marginLeft: 10, fontSize: 13, color: "var(--moss)" }}>You rated this {myRating}★</span>
      ) : (
        <span style={{ marginLeft: 10 }}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => rate(n)}
              disabled={busy}
              style={{ background: "none", border: "none", cursor: "pointer", fontSize: 16, padding: "0 1px" }}
              aria-label={`Rate ${n} stars`}
            >
              ☆
            </button>
          ))}
        </span>
      )}
      {error && <span style={{ color: "red", fontSize: 13, marginLeft: 8 }}>{error}</span>}
    </div>
  );
}
