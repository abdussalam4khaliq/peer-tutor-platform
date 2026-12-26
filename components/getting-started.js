"use client";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

// each step points at a real dashboard button
const TOUR = [
  ['.quick-grid a[href="/notes"]', "School notes", "Find your course here. Read its topics, take tests, use flashcards and ask questions in its forum."],
  ['.quick-grid a[href="/planner"]', "Study planner", "Give it your exam date and it tells you what to study each day."],
  ['.quick-grid a[href="/groups"]', "Study groups", "Study with a few coursemates: group tests, a scoreboard and voice notes."],
  ['.quick-grid a[href="/progress"]', "My progress", "See your streak, your weak topics and what to do next."],
];

function Spotlight({ step, onNext, onClose }) {
  const [box, setBox] = useState(null);
  const [selector, title, body] = TOUR[step];

  useEffect(() => {
    const el = document.querySelector(selector);
    if (!el) return setBox(null);
    el.scrollIntoView({ block: "center" });
    const place = () => setBox(el.getBoundingClientRect());
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [selector]);

  if (!box) return null;
  const below = box.bottom + 190 < window.innerHeight;

  return (
    <div role="dialog" aria-modal="true" aria-label={title} style={{ position: "fixed", inset: 0, zIndex: 100 }}>
      <div style={{ position: "fixed", top: box.top - 6, left: box.left - 6, width: box.width + 12, height: box.height + 12, borderRadius: 10, border: "2px solid #fff", boxShadow: "0 0 0 9999px rgba(10, 16, 30, 0.7)" }} />
      <div className="card" style={{ position: "fixed", left: 16, right: 16, maxWidth: 360, margin: "0 auto", ...(below ? { top: box.bottom + 16 } : { bottom: window.innerHeight - box.top + 16 }) }}>
        <h3>{title}</h3>
        <p>{body}</p>
        <div className="action-row">
          <button className="btn btn-sm" autoFocus onClick={onNext}>{step === TOUR.length - 1 ? "Done" : `Next (${step + 1}/${TOUR.length})`}</button>
          <button className="btn btn-sm btn-outline" onClick={onClose}>Skip</button>
        </div>
      </div>
    </div>
  );
}

export default function GettingStarted() {
  const [tasks, setTasks] = useState([]);
  const [step, setStep] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const { data } = await createClient().rpc("my_tasks");
    setTasks(data || []);
    // the tour is only for students still inside a task window
    try { if (data?.length && !localStorage.getItem("tour-seen")) setStep(0); } catch {}
  }, []);
  useEffect(() => { load(); }, [load]);

  function closeTour() {
    setStep(null);
    try { localStorage.setItem("tour-seen", "1"); } catch {}
  }

  async function claim(id) {
    const { error } = await createClient().rpc("claim_task", { p_task: id });
    if (error) return setError(error.message);
    await load();
  }

  return (
    <>
      {step !== null && <Spotlight step={step} onClose={closeTour} onNext={() => (step === TOUR.length - 1 ? closeTour() : setStep(step + 1))} />}
      {error && <p role="alert">{error}</p>}
      {tasks.filter((t) => !t.claimed).map((t) => (
        <div key={t.id} className="card">
          <h3>{t.title}: earn {t.reward} premium days</h3>
          <p><small>Ends {new Date(t.ends_at).toLocaleDateString()}</small></p>
          {t.goals.map((g) => (
            <p key={g.label}>{g.have >= g.need ? "✓" : "○"} <a href={g.href}>{g.label}</a> ({g.have}/{g.need})</p>
          ))}
          {t.done && <button className="btn btn-sm" onClick={() => claim(t.id)}>Claim reward</button>}
        </div>
      ))}
    </>
  );
}
