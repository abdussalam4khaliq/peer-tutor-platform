"use client";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import GroupPlan from "./group-plan";
import VoiceNotes from "./voice-notes";

export default function GroupPage() {
  const { id } = useParams();
  const [group, setGroup] = useState(null);
  const [topic, setTopic] = useState("");
  const [answers, setAnswers] = useState({});
  const [error, setError] = useState("");
  const [paused, setPaused] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await createClient().rpc("group_view", { p_group: id });
    if (!error) return setGroup(data);
    const { data: isPaused } = await createClient().rpc("group_is_paused", { p_group: id });
    if (isPaused) setPaused(true);
    else setError(error.message);
  }, [id]);
  useEffect(() => { load(); }, [load]);

  async function call(fn, args) {
    setError("");
    const { error } = await createClient().rpc(fn, args);
    if (error) return setError(error.message);
    await load();
  }

  if (paused) return (
    <>
      <h1>This group is paused</h1>
      <p className="lede-sm">No member has Premium for this course right now. Your scores and history are saved, and the group comes back as soon as anyone in it subscribes.</p>
      <div className="action-row">
        <a className="btn btn-sm" href="/premium">Get Premium</a>
        <button className="btn btn-sm btn-outline" onClick={async () => { await createClient().rpc("group_leave", { p_group: id }); window.location.href = "/groups"; }}>Leave group</button>
      </div>
    </>
  );
  if (!group) return <><p>{error || "Loading…"}</p></>;
  const { test } = group;

  return (
    <>
      <h1>{group.name}</h1>
      <p className="lede-sm">Invite code: <strong>{group.code}</strong> · <a href={`/groups?code=${group.code}`}>invite link</a> (copy and share)</p>
      {error && <p role="alert">{error}</p>}

      <GroupPlan groupId={id} />

      <h2>This week</h2>
      <ol className="card" style={{ paddingLeft: 36 }}>{(group.board || []).map((m, i) => <li key={i}>{m.name}: {m.points} points</li>)}</ol>

      <h2>Weak spots</h2>
      {group.weak ? <ul className="card" style={{ paddingLeft: 36 }}>{group.weak.map((w) => <li key={w.title}>{w.title} (group average {w.score}%)</li>)}</ul> : <p>None yet.</p>}

      <h2>Group test</h2>
      {!test && (
        <>
          <select value={topic} onChange={(e) => setTopic(e.target.value)}>
            <option value="">Choose a topic</option>
            {(group.topics || []).map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </select>{" "}
          <button className="btn btn-sm" disabled={!topic} onClick={() => { setAnswers({}); call("group_test_start", { p_group: id, p_topic: topic }); }}>Start a 24-hour test</button>
        </>
      )}
      {test && <p>{test.title}, closes {new Date(test.ends_at).toLocaleString()}</p>}
      {test && test.mine !== null && <p>You scored {test.mine} of {test.questions.length}.</p>}
      {test && test.mine === null && (
        <>
          {test.questions.map((q, i) => (
            <fieldset key={i} className="card">
              <legend>{q.question}</legend>
              {q.options.map((o, j) => (
                <label key={j} style={{ display: "block" }}>
                  <input type="radio" style={{ width: "auto" }} name={`q${i}`} checked={answers[i] === j} onChange={() => setAnswers({ ...answers, [i]: j })} /> {o}
                </label>
              ))}
            </fieldset>
          ))}
          <button className="btn" onClick={() => call("group_test_submit", { p_test: test.id, p_answers: test.questions.map((_, i) => answers[i] ?? null) })}>Submit</button>
        </>
      )}

      <VoiceNotes groupId={id} />

      <p><button className="btn btn-sm btn-outline" onClick={async () => { await createClient().rpc("group_leave", { p_group: id }); window.location.href = "/groups"; }}>Leave group</button></p>
    </>
  );
}
