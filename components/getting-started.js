"use client";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const TOUR = [
  ["School notes", "Find your course, read its topics, take tests and use flashcards."],
  ["Study planner", "Give it your exam date and it tells you what to study each day."],
  ["Study groups and forums", "Ask questions on a course forum, or study with a small group."],
];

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
      {step !== null && (
        <div className="card" role="dialog" aria-label="Quick tour">
          <h3>{TOUR[step][0]}</h3>
          <p>{TOUR[step][1]}</p>
          <div className="action-row">
            <button className="btn btn-sm" onClick={() => (step === TOUR.length - 1 ? closeTour() : setStep(step + 1))}>{step === TOUR.length - 1 ? "Done" : "Next"}</button>
            <button className="btn btn-sm btn-outline" onClick={closeTour}>Skip</button>
          </div>
        </div>
      )}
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
