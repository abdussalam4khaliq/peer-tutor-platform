"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { SCALES, CLASSES, totals, overall, classOf, needed } from "@/lib/cgpa";

const DRAFT = "coursemate-cgpa-draft";
const course = () => ({ code: "", units: "", grade: "" });
const semester = (n) => ({ name: `Semester ${n}`, courses: [course(), course(), course()] });
const blank = () => ({ scale: "5", cutoffs: SCALES[5].cutoffs, priorCgpa: "", priorUnits: "", semesters: [semester(1)] });

export default function Calculator({ userId }) {
  const [data, setData] = useState(blank);
  const [ready, setReady] = useState(false);
  const [canSave, setCanSave] = useState(true);
  const [message, setMessage] = useState("");
  const [target, setTarget] = useState("");
  const [remaining, setRemaining] = useState("");

  useEffect(() => {
    (async () => {
      let draft = null;
      try { draft = JSON.parse(localStorage.getItem(DRAFT)); } catch {}
      if (userId) {
        const { data: row, error } = await createClient().from("cgpa_records").select("data").eq("profile_id", userId).maybeSingle();
        if (error) {
          setCanSave(false);
          setMessage("We couldn't load your saved results. Refresh before saving.");
        } else if (row) setData(row.data);
        else if (draft) {
          setData(draft);
          setMessage("These are the results you entered before logging in. Tap Save to keep them.");
        }
      } else if (draft) setData(draft);
      setReady(true);
    })();
  }, [userId]);

  // Visitors' entries stay on their own device so they survive signing up.
  useEffect(() => {
    if (ready && !userId) try { localStorage.setItem(DRAFT, JSON.stringify(data)); } catch {}
  }, [data, ready, userId]);

  const change = (patch) => { setData((d) => ({ ...d, ...patch })); if (canSave) setMessage(""); };
  const setSemester = (i, patch) => change({ semesters: data.semesters.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const setCourse = (i, k, patch) => setSemester(i, { courses: data.semesters[i].courses.map((c, j) => (j === k ? { ...c, ...patch } : c)) });

  async function save() {
    setMessage("Saving...");
    const { error } = await createClient().from("cgpa_records").upsert({ profile_id: userId, data, updated_at: new Date().toISOString() });
    if (!error) try { localStorage.removeItem(DRAFT); } catch {}
    setMessage(error ? "Could not save. Please try again." : "Saved.");
  }

  if (!ready) return <p>Loading...</p>;

  const max = Number(data.scale);
  const total = overall(data);
  const goal = Number(target), left = Number(remaining);
  const need = goal > 0 && goal <= max && left > 0 ? needed(goal, total, left) : null;

  return (
    <>
      <div className="card">
        <p style={{ margin: 0, fontSize: 28, fontWeight: 700 }}>CGPA: {total.cgpa === null ? "–" : total.cgpa.toFixed(2)}</p>
        <p style={{ margin: 0 }}>{total.cgpa === null ? "Add your courses below." : `${classOf(total.cgpa, data.cutoffs)} · ${total.units} units`}</p>
      </div>

      <div className="card">
        <label>Grading scale
          <select value={data.scale} onChange={(e) => change({ scale: e.target.value, cutoffs: SCALES[e.target.value].cutoffs })}>
            <option value="5">5-point</option>
            <option value="4">4-point</option>
          </select>
        </label>
        <details>
          <summary>Class of degree cut-offs (check your school handbook)</summary>
          {CLASSES.map((name, i) => (
            <label key={name}>{name} from
              <input type="number" step="0.01" min="0" max={max} value={data.cutoffs[i]}
                onChange={(e) => change({ cutoffs: data.cutoffs.map((c, j) => (j === i ? e.target.value : c)) })} />
            </label>
          ))}
        </details>
        <details>
          <summary>Skip typing old semesters</summary>
          <p>Enter your CGPA and total units so far, then add only newer courses below.</p>
          <label>CGPA so far <input type="number" step="0.01" min="0" max={max} value={data.priorCgpa} onChange={(e) => change({ priorCgpa: e.target.value })} /></label>
          <label>Units so far <input type="number" min="0" value={data.priorUnits} onChange={(e) => change({ priorUnits: e.target.value })} /></label>
        </details>
      </div>

      {data.semesters.map((s, i) => {
        const t = totals(s.courses, data.scale);
        return (
          <div key={i} className="card">
            <input aria-label="Semester name" value={s.name} maxLength={40} onChange={(e) => setSemester(i, { name: e.target.value })} />
            {s.courses.map((c, k) => (
              <div key={k} style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr auto", gap: 6, marginTop: 6 }}>
                <input aria-label="Course code" placeholder="Course" maxLength={20} value={c.code} onChange={(e) => setCourse(i, k, { code: e.target.value })} />
                <input aria-label="Units" placeholder="Units" type="number" min="0" max="30" value={c.units} onChange={(e) => setCourse(i, k, { units: e.target.value })} />
                <select aria-label="Grade" value={c.grade} onChange={(e) => setCourse(i, k, { grade: e.target.value })}>
                  <option value="">Grade</option>
                  {Object.keys(SCALES[data.scale].grades).map((g) => <option key={g}>{g}</option>)}
                </select>
                <button type="button" className="btn btn-outline btn-sm" aria-label="Remove course" onClick={() => setSemester(i, { courses: s.courses.filter((_, j) => j !== k) })}>×</button>
              </div>
            ))}
            <p>GPA: <strong>{t.units ? (t.points / t.units).toFixed(2) : "–"}</strong></p>
            <div className="action-row">
              <button type="button" className="btn btn-sm" onClick={() => setSemester(i, { courses: [...s.courses, course()] })}>Add course</button>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => window.confirm(`Remove ${s.name}?`) && change({ semesters: data.semesters.filter((_, j) => j !== i) })}>Remove semester</button>
            </div>
          </div>
        );
      })}
      <button type="button" className="btn btn-outline btn-sm" onClick={() => change({ semesters: [...data.semesters, semester(data.semesters.length + 1)] })}>Add semester</button>

      <div className="card" style={{ marginTop: 16 }}>
        <h2>Target planner</h2>
        <label>CGPA I want <input type="number" step="0.01" min="0" max={max} value={target} onChange={(e) => setTarget(e.target.value)} /></label>
        <label>Units I still have to take <input type="number" min="1" value={remaining} onChange={(e) => setRemaining(e.target.value)} /></label>
        {need !== null && (
          <p>
            {need > max + 1e-9
              ? `Not reachable with ${left} units. The highest you can finish on is ${((total.points + max * left) / (total.units + left)).toFixed(2)}.`
              : need <= 0
                ? "You stay at or above this target whatever you score in these units."
                : `You need an average GPA of at least ${(Math.ceil(need * 100 - 1e-6) / 100).toFixed(2)} over these units.`}
          </p>
        )}
      </div>

      {userId ? (
        <button type="button" className="btn" onClick={save} disabled={!canSave}>Save my results</button>
      ) : (
        <p><a href="/signup">Create a free account</a> or <a href="/login">log in</a> to save your results. Only you can see them in your account.</p>
      )}
      {message && <p role="status">{message}</p>}
    </>
  );
}
