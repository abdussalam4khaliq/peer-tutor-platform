"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { HOURS } from "./plan-controls";

const DAYS = [
  [1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [7, "Sun"],
];

export default function PlanForm({ courses }) {
  const router = useRouter();
  const supabase = createClient();

  const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString("en-CA", { timeZone: "Africa/Lagos" });

  const [courseId, setCourseId] = useState(courses[0]?.id || "");
  const [examDate, setExamDate] = useState("");
  const [days, setDays] = useState([1, 2, 3, 4, 5, 6]);
  const [minutes, setMinutes] = useState(45);
  const [reminder, setReminder] = useState("19");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);

  function toggleDay(d) {
    setDays((cur) => (cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d].sort()));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (!courseId || !examDate) {
      setError("Choose a course and your exam date.");
      return;
    }
    if (days.length === 0) {
      setError("Choose at least one day you can study.");
      return;
    }
    setBusy(true);
    const { data, error: rpcError } = await supabase.rpc("create_study_plan", {
      p_course: courseId,
      p_exam_date: examDate,
      p_days: days,
      p_minutes: Number(minutes),
      p_reminder_hour: reminder === "" ? null : Number(reminder),
    });
    setBusy(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setMessage(
      data.not_scheduled > 0
        ? `Plan made: ${data.tasks} tasks over ${data.study_days} study days. It doesn't fit everything, so add more minutes or days for a fuller plan.`
        : `Plan made: ${data.tasks} tasks over ${data.study_days} study days.`
    );
    setExamDate("");
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <label>
        Course
        <select value={courseId} onChange={(e) => setCourseId(e.target.value)}>
          {courses.map((c) => (
            <option key={c.id} value={c.id}>
              {c.code} — {c.title}
            </option>
          ))}
        </select>
      </label>

      <label>
        Exam date
        <input type="date" min={tomorrow} value={examDate} onChange={(e) => setExamDate(e.target.value)} required />
      </label>

      <div>
        <p style={{ margin: "0 0 6px" }}>Days you can study</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {DAYS.map(([d, label]) => (
            <label key={d} style={{ display: "flex", gap: 4, alignItems: "center" }}>
              <input type="checkbox" checked={days.includes(d)} onChange={() => toggleDay(d)} style={{ width: "auto" }} />
              {label}
            </label>
          ))}
        </div>
      </div>

      <label>
        Time you have on each of those days
        <select value={minutes} onChange={(e) => setMinutes(e.target.value)}>
          {[20, 30, 45, 60, 90, 120].map((m) => (
            <option key={m} value={m}>
              {m} minutes
            </option>
          ))}
        </select>
      </label>

      <label>
        Reminder
        <select value={reminder} onChange={(e) => setReminder(e.target.value)}>
          <option value="">No reminder</option>
          {HOURS.map(([h, label]) => (
            <option key={h} value={h}>
              Every day at {label}
            </option>
          ))}
        </select>
      </label>

      {error && <p style={{ color: "red", margin: 0 }}>{error}</p>}
      {message && <p style={{ color: "var(--moss)", margin: 0 }}>{message}</p>}

      <button type="submit" className="btn" disabled={busy} style={{ alignSelf: "flex-start" }}>
        {busy ? "Planning..." : "Make my plan"}
      </button>
      <p style={{ margin: 0, fontSize: 13, color: "var(--ink-600)" }}>
        Making a new plan for a course replaces the old one for that course.
      </p>
    </form>
  );
}
