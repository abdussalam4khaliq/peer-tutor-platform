"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function MockPage() {
  const { courseId } = useParams();
  const [data, setData] = useState(null);
  const [answers, setAnswers] = useState({});
  const [left, setLeft] = useState(0);
  const [count, setCount] = useState(30);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const deadline = useRef(0);

  const load = useCallback(async () => {
    const { data, error } = await createClient().rpc("mock_latest", { p_course: courseId });
    if (error || !data) return setError(error?.message || "Not available");
    const exam = data.exam;
    if (exam) {
      deadline.current = Date.now() + exam.seconds_left * 1000;
      setLeft(exam.seconds_left);
      let saved = {};
      try { saved = JSON.parse(localStorage.getItem(`mock-${exam.id}`)) || {}; } catch {}
      setAnswers(saved);
    }
    setData(data);
  }, [courseId]);
  useEffect(() => { load(); }, [load]);

  const exam = data?.exam;
  const open = exam && exam.score === null;

  const submit = useCallback(async () => {
    setBusy(true);
    setError("");
    const { error } = await createClient().rpc("mock_submit", { p_exam: exam.id, p_answers: exam.questions.map((_, i) => answers[i] ?? null) });
    if (error) setError("Couldn't submit. Check your connection and tap Submit again.");
    else await load();
    setBusy(false);
  }, [exam, answers, load]);

  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setLeft(Math.max(0, Math.round((deadline.current - Date.now()) / 1000))), 1000);
    return () => clearInterval(timer);
  }, [open]);

  // hand in automatically when time runs out (tried once; the button stays for a retry)
  const autoSent = useRef("");
  useEffect(() => {
    if (open && left === 0 && autoSent.current !== exam.id) { autoSent.current = exam.id; submit(); }
  }, [open, left, exam, submit]);

  function choose(i, j) {
    const next = { ...answers, [i]: j };
    setAnswers(next);
    try { localStorage.setItem(`mock-${exam.id}`, JSON.stringify(next)); } catch {}
  }

  async function start() {
    setBusy(true);
    setError("");
    const { error } = await createClient().rpc("mock_start", { p_course: courseId, p_count: count });
    if (error) setError(error.message);
    else await load();
    setBusy(false);
  }

  return (
    <>
      <p><a href={`/notes/${courseId}`}>← Back to notes</a></p>
      <h1>Mock exam</h1>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p>Loading…</p>}

      {data && !open && (
        <div className="card">
          <label>Questions <select value={count} onChange={(e) => setCount(Number(e.target.value))}>{[20, 30, 50].map((n) => <option key={n}>{n}</option>)}</select></label>
          <p><small>One minute per question, drawn from all topics in this course.</small></p>
          <button className="btn" disabled={busy} onClick={start}>Start</button>
        </div>
      )}

      {open && <p className="card" role="timer" style={{ position: "sticky", top: 0 }}><strong>{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</strong> left · {Object.keys(answers).length} of {exam.questions.length} answered</p>}
      {exam && !open && <h2>Last result: {exam.score} of {exam.questions.length}</h2>}

      {exam?.questions.map((q, i) => (
        <fieldset key={i} className="card">
          <legend>{i + 1}. {q.question}</legend>
          {q.options.map((o, j) => (
            <label key={j} style={{ display: "block" }}>
              <input type="radio" style={{ width: "auto" }} name={`q${i}`} disabled={!open || left === 0} checked={(open ? answers[i] : exam.answers?.[i]) === j} onChange={() => choose(i, j)} /> {o}
              {!open && exam.key?.[i].correct === j && " ✓"}
            </label>
          ))}
          {!open && exam.key && <p><small>{q.topic}. {exam.key[i].why}</small></p>}
        </fieldset>
      ))}
      {open && <button className="btn" disabled={busy} onClick={submit}>Submit</button>}

      {data?.history && (
        <>
          <h2>Recent scores</h2>
          {data.history.map((h) => <p key={h.created_at}>{new Date(h.created_at).toLocaleDateString()}: {h.score} of {h.total}</p>)}
        </>
      )}
    </>
  );
}
