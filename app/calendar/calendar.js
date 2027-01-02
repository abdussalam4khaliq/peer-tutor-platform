"use client";

import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

const CATEGORIES = [["resumption", "Resumption"], ["registration", "Registration"], ["lectures", "Lectures"], ["exams", "Exams"], ["holiday", "Holiday or break"], ["other", "Other"]];
const EMPTY = { id: null, title: "", category: "exams", start: "", end: "" };
const day = (d) => new Date(`${d}T12:00:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export default function Calendar({ admin, schoolId, schools }) {
  const [school, setSchool] = useState(schoolId || "");
  const [events, setEvents] = useState(null);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error: failed } = await createClient().rpc("calendar_events", { p_school: school || null });
    if (failed) setError("We couldn't load the calendar. Please refresh.");
    setEvents(data || []);
  }, [school]);
  useEffect(() => { load(); }, [load]);

  async function run(name, args) {
    setBusy(true);
    setError("");
    const { error: failed } = await createClient().rpc(name, args);
    if (failed) setError(failed.message);
    else await load();
    setBusy(false);
    return !failed;
  }

  async function submit(e) {
    e.preventDefault();
    const ok = await run("save_event", { p_id: form.id, p_school: school || null, p_title: form.title, p_category: form.category, p_start: form.start, p_end: form.end || null });
    if (ok) setForm(EMPTY);
  }

  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  return (
    <>
      {admin && (
        <label>School
          <select value={school} onChange={(e) => { setSchool(e.target.value); setForm(EMPTY); }}>
            <option value="">All schools</option>
            {schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </label>
      )}

      {(!admin || school || form.id) ? (
        <form onSubmit={submit} className="card">
          <strong>{form.id ? "Edit event" : "Add an event"}</strong>
          <label>What is happening? <input value={form.title} onChange={set("title")} required minLength={3} maxLength={100} /></label>
          <label>Type <select value={form.category} onChange={set("category")}>{CATEGORIES.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
          <label>Starts <input type="date" value={form.start} onChange={set("start")} required /></label>
          <label>Ends (if more than one day) <input type="date" value={form.end} min={form.start} onChange={set("end")} /></label>
          <div className="action-row">
            <button className="btn btn-sm" disabled={busy}>{form.id ? "Save changes" : "Add event"}</button>
            {form.id && <button type="button" className="btn btn-outline btn-sm" onClick={() => setForm(EMPTY)}>Cancel</button>}
          </div>
        </form>
      ) : <p>Choose a school to add an event.</p>}

      {error && <p role="alert">{error}</p>}
      {events === null ? <p>Loading...</p> : events.length === 0 ? <p>No events yet. Add the first one.</p> : events.map((e) => {
        const status = e.official ? "Official" : e.wrongs > 0 && e.wrongs >= e.confirms ? "Disputed" : e.confirms >= 2 ? "Confirmed by students" : "Not yet confirmed";
        return (
          <div key={e.id} className="card">
            <strong>{e.title}</strong> <span className={`badge${status === "Disputed" ? " badge-amber" : ""}`}>{status}</span>
            <p style={{ margin: "4px 0" }}>
              {day(e.starts_on)}{e.ends_on !== e.starts_on && ` to ${day(e.ends_on)}`} · {CATEGORIES.find(([k]) => k === e.category)?.[1]}
              {admin && !school && ` · ${e.school}`}
            </p>
            <p style={{ margin: "4px 0", fontSize: 13 }}>{e.confirms} confirmed · {e.wrongs} say it&apos;s wrong</p>
            <div className="action-row">
              {!e.mine && e.school_id === schoolId && (
                <>
                  <button type="button" className={`btn btn-sm${e.my_vote === false ? "" : " btn-outline"}`} disabled={busy} onClick={() => run("vote_event", { p_id: e.id, p_wrong: false })}>Confirm</button>
                  <button type="button" className={`btn btn-sm${e.my_vote === true ? "" : " btn-outline"}`} disabled={busy} onClick={() => run("vote_event", { p_id: e.id, p_wrong: true })}>Wrong date</button>
                </>
              )}
              {admin && <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => run("set_event_official", { p_id: e.id, p_official: !e.official })}>{e.official ? "Remove official" : "Mark official"}</button>}
              {(admin || e.mine) && (
                <>
                  <button type="button" className="btn btn-outline btn-sm" onClick={() => { setForm({ id: e.id, title: e.title, category: e.category, start: e.starts_on, end: e.ends_on }); window.scrollTo(0, 0); }}>Edit</button>
                  <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => window.confirm(`Delete "${e.title}"?`) && run("delete_event", { p_id: e.id })}>Delete</button>
                </>
              )}
            </div>
          </div>
        );
      })}
    </>
  );
}
