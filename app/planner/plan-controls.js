"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export const HOURS = [
  [5, "5:00 am"], [6, "6:00 am"], [7, "7:00 am"], [12, "12:00 pm"], [15, "3:00 pm"],
  [17, "5:00 pm"], [18, "6:00 pm"], [19, "7:00 pm"], [20, "8:00 pm"], [21, "9:00 pm"],
];

export function TaskRow({ task, label, href, auto, dueLabel, compact }) {
  const router = useRouter();
  const supabase = createClient();
  const [busy, setBusy] = useState(false);
  const done = Boolean(task.done_at);

  async function toggle() {
    setBusy(true);
    await supabase.rpc("set_study_task_done", { p_task: task.id, p_done: !done });
    setBusy(false);
    router.refresh();
  }

  return (
    <div style={{ display: "flex", gap: 10, alignItems: "flex-start", margin: compact ? "2px 0" : "6px 0", opacity: done ? 0.55 : 1 }}>
      <input
        type="checkbox"
        checked={done}
        onChange={toggle}
        disabled={busy}
        aria-label={`Mark done: ${label}`}
        style={{ width: "auto", marginTop: 4 }}
      />
      <span style={{ fontSize: 15 }}>
        <a href={href} style={{ textDecoration: done ? "line-through" : "none" }}>
          {label}
        </a>{" "}
        <span style={{ fontSize: 13, color: "var(--ink-600)" }}>
          {task.minutes} min{dueLabel ? ` · was ${dueLabel}` : ""}
          {auto && !done ? " · ticks itself when you finish" : ""}
        </span>
      </span>
    </div>
  );
}

export function PlanActions({ planId, reminderHour, hasOverdue }) {
  const router = useRouter();
  const supabase = createClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);

  async function rebuild() {
    setBusy(true);
    setError(null);
    setMessage(null);
    const { data, error: rpcError } = await supabase.rpc("generate_study_plan", { p_plan: planId });
    setBusy(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setMessage(`Plan rebuilt from today: ${data.tasks} tasks.`);
    router.refresh();
  }

  async function remove() {
    if (!window.confirm("Delete this plan?")) return;
    setBusy(true);
    await supabase.rpc("archive_study_plan", { p_plan: planId });
    setBusy(false);
    router.refresh();
  }

  async function changeReminder(e) {
    const value = e.target.value === "" ? -1 : Number(e.target.value);
    await supabase.rpc("set_study_reminder", { p_plan: planId, p_hour: value });
    router.refresh();
  }

  return (
    <div style={{ marginTop: 14, borderTop: "1px solid var(--line, #e5e5e5)", paddingTop: 12 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button type="button" className={`btn btn-sm ${hasOverdue ? "" : "btn-outline"}`} onClick={rebuild} disabled={busy}>
          Rebuild plan from today
        </button>
        <button type="button" className="btn btn-outline btn-sm" onClick={remove} disabled={busy}>
          Delete plan
        </button>
        <label style={{ fontSize: 13, display: "flex", gap: 6, alignItems: "center" }}>
          Daily reminder
          <select defaultValue={reminderHour ?? ""} onChange={changeReminder} style={{ width: "auto" }}>
            <option value="">Off</option>
            {HOURS.map(([h, label]) => (
              <option key={h} value={h}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p style={{ margin: "8px 0 0", fontSize: 12, color: "var(--ink-600)" }}>
        Rebuild after you take tests or fall behind: finished tasks stay, and the rest is planned again from today.
        Reminders arrive as phone notifications once you switch them on under your notification settings.
      </p>
      {message && <p style={{ color: "var(--moss)", fontSize: 14, margin: "6px 0 0" }}>{message}</p>}
      {error && <p style={{ color: "red", fontSize: 14, margin: "6px 0 0" }}>{error}</p>}
    </div>
  );
}
