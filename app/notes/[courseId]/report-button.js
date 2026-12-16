"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

const REASONS = [
  "Wrong or misleading information",
  "Not course material",
  "Offensive or inappropriate",
  "Other",
];

export default function ReportButton({ topicId }) {
  const supabase = createClient();

  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(REASONS[0]);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [done, setDone] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);

    const {
      data: { user },
    } = await supabase.auth.getUser();

    const text = details.trim() ? `${reason}: ${details.trim()}` : reason;
    const { error: insertError } = await supabase.from("content_reports").insert({
      reporter_id: user.id,
      target_type: "school_topic",
      target_id: topicId,
      reason: text.slice(0, 500),
    });
    setBusy(false);

    if (insertError) {
      setError(
        insertError.code === "23505"
          ? "You've already reported this topic."
          : "Sorry, we couldn't send your report. Please try again."
      );
      return;
    }
    setDone(true);
    setOpen(false);
  }

  if (done) {
    return <p style={{ fontSize: 14, color: "var(--moss)", margin: 0 }}>Thanks, your report was sent.</p>;
  }

  if (!open) {
    return (
      <button type="button" className="btn btn-outline btn-sm" onClick={() => setOpen(true)}>
        Report a problem
      </button>
    );
  }

  return (
    <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 8, maxWidth: 420 }}>
      <select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="What is wrong with this topic?">
        {REASONS.map((r) => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
      </select>
      <textarea
        rows={2}
        placeholder="Tell us more (optional)"
        value={details}
        onChange={(e) => setDetails(e.target.value)}
        maxLength={400}
      />
      {error && <p style={{ color: "red", margin: 0 }}>{error}</p>}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="submit" className="btn btn-sm" disabled={busy}>
          {busy ? "Sending..." : "Send report"}
        </button>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setOpen(false)} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
