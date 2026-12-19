"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const RATINGS = [
  { id: "again", label: "Again", hint: "1", note: "in 10 min" },
  { id: "hard", label: "Hard", hint: "2", note: "soon" },
  { id: "good", label: "Good", hint: "3", note: "later" },
  { id: "easy", label: "Easy", hint: "4", note: "much later" },
];

export default function FlashcardDeck({ topicId, courseId }) {
  const supabase = createClient();

  // loading | preparing | unavailable | ready | done | error
  const [phase, setPhase] = useState("loading");
  const [queue, setQueue] = useState([]);
  const [stats, setStats] = useState(null);
  const [sessionSize, setSessionSize] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [reviewed, setReviewed] = useState(0);

  const load = useCallback(
    async ({ silent = false } = {}) => {
      if (!silent) {
        setError(null);
        setPhase("loading");
      }
      const { data, error: rpcError } = await supabase.rpc("get_flashcard_session", { p_topic: topicId });
      if (rpcError) {
        setError(rpcError.message);
        setPhase("error");
        return;
      }
      if (data.status === "preparing") {
        setPhase("preparing");
        return;
      }
      if (data.status === "unavailable") {
        setPhase("unavailable");
        return;
      }
      setQueue(data.cards);
      setSessionSize(data.cards.length);
      setStats(data.stats);
      setReviewed(0);
      setRevealed(false);
      setPhase(data.cards.length ? "ready" : "done");
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [topicId]
  );

  useEffect(() => {
    load();
  }, [load]);

  // the cards are being written in the background: check again every few seconds
  useEffect(() => {
    if (phase !== "preparing") return undefined;
    const timer = setInterval(() => load({ silent: true }), 8000);
    return () => clearInterval(timer);
  }, [phase, load]);

  const rate = useCallback(
    async (rating) => {
      if (busy || queue.length === 0) return;
      const card = queue[0];
      setBusy(true);
      const { error: rpcError } = await supabase.rpc("review_flashcard", { p_card: card.id, p_rating: rating });
      setBusy(false);
      if (rpcError) {
        setError(rpcError.message);
        return;
      }
      setError(null);
      const rest = queue.slice(1);
      // a card you got wrong comes back once more in this session
      const next = rating === "again" && !card.retried ? [...rest, { ...card, retried: true }] : rest;
      setQueue(next);
      setReviewed((n) => n + 1);
      setRevealed(false);
      if (next.length === 0) setPhase("done");
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy, queue]
  );

  // keyboard: space shows the answer, 1 to 4 rate it
  useEffect(() => {
    if (phase !== "ready") return undefined;
    function onKey(e) {
      if (e.target && ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName)) return;
      if (e.code === "Space") {
        e.preventDefault();
        setRevealed((r) => !r);
      } else if (revealed && ["1", "2", "3", "4"].includes(e.key)) {
        rate(RATINGS[Number(e.key) - 1].id);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, revealed, rate]);

  if (phase === "loading") return <p>Getting your cards...</p>;

  if (phase === "preparing") {
    return (
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Preparing your flashcards</h2>
        <p>
          The cards for this topic are being written from the notes. This usually takes about a minute. This page checks
          again by itself.
        </p>
      </div>
    );
  }

  if (phase === "unavailable") {
    return (
      <div className="card">
        <p>We couldn&apos;t prepare flashcards for this topic just now. Please try again in a little while.</p>
        <a className="btn btn-sm" href={`/notes/${courseId}?topic=${topicId}`}>
          ← Back to the notes
        </a>
      </div>
    );
  }

  if (phase === "error" && queue.length === 0) {
    return (
      <div className="card">
        <p>{error}</p>
        <a className="btn btn-sm" href={`/notes/${courseId}?topic=${topicId}`}>
          ← Back to the notes
        </a>
      </div>
    );
  }

  if (phase === "done") {
    return (
      <div className="card">
        <h2 style={{ marginTop: 0 }}>{reviewed > 0 ? "Session complete 🎉" : "Nothing due right now"}</h2>
        <p>
          {reviewed > 0
            ? `You reviewed ${reviewed} card${reviewed === 1 ? "" : "s"}. Cards you rated well will come back after a few days, so keep your streak going.`
            : "You're all caught up on this topic. Come back later, when more cards are due."}
        </p>
        {stats && (
          <p style={{ fontSize: 14, color: "var(--ink-600)" }}>
            {stats.total} cards in this topic · {stats.learned} well learned
          </p>
        )}
        <div className="action-row">
          <a className="btn btn-sm" href={`/notes/${courseId}?topic=${topicId}`}>
            Back to the notes
          </a>
          <a className="btn btn-outline btn-sm" href={`/notes/${courseId}/test/${topicId}`}>
            Test yourself →
          </a>
          <button type="button" className="btn btn-outline btn-sm" onClick={() => load()}>
            Check for more cards
          </button>
        </div>
      </div>
    );
  }

  const card = queue[0];
  const done = Math.min(reviewed, sessionSize);
  const percent = sessionSize ? Math.round((done / sessionSize) * 100) : 0;

  return (
    <div>
      <div className="reader__progress" style={{ margin: "0 0 12px" }}>
        <p>
          {queue.length} card{queue.length === 1 ? "" : "s"} left
          {stats ? ` · ${stats.due} due · ${stats.new} new` : ""}
        </p>
        <div className="reader__progress-bar">
          <span style={{ width: `${percent}%` }} />
        </div>
      </div>

      <div
        className="card"
        role="button"
        tabIndex={0}
        onClick={() => setRevealed((r) => !r)}
        onKeyDown={(e) => {
          if (e.key === "Enter") setRevealed((r) => !r);
        }}
        style={{ minHeight: 220, display: "flex", flexDirection: "column", justifyContent: "center", cursor: "pointer", textAlign: "center" }}
        aria-label={revealed ? "Hide the answer" : "Show the answer"}
      >
        <p style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: 1, color: "var(--ink-600)", margin: "0 0 10px" }}>
          {card.is_new ? "New card" : "Review"} · {revealed ? "Answer" : "Question"}
        </p>
        <p style={{ fontSize: 20, fontWeight: 600, margin: 0 }}>{card.front}</p>
        {revealed && (
          <p style={{ fontSize: 17, margin: "16px 0 0", paddingTop: 16, borderTop: "1px solid var(--line, #e5e5e5)" }}>
            {card.back}
          </p>
        )}
      </div>

      {!revealed ? (
        <button type="button" className="btn" onClick={() => setRevealed(true)} style={{ width: "100%" }}>
          Show answer (space)
        </button>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8 }}>
          {RATINGS.map((r) => (
            <button
              key={r.id}
              type="button"
              className={r.id === "again" ? "btn btn-outline" : "btn"}
              onClick={() => rate(r.id)}
              disabled={busy}
              style={{ padding: "10px 4px", lineHeight: 1.2 }}
            >
              {r.label}
              <br />
              <small style={{ fontWeight: 400 }}>{r.note}</small>
            </button>
          ))}
        </div>
      )}
      {error && <p style={{ color: "red" }}>{error}</p>}
    </div>
  );
}
