"use client";
import { useCallback, useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function GroupPlan({ groupId }) {
  const [plan, setPlan] = useState(null);
  const [form, setForm] = useState({ topics: "", due: "", exam: "" });
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const { data } = await createClient().rpc("group_plan_get", { p_group: groupId });
    if (!data) return;
    setPlan(data);
    setForm({ topics: data.goal_topics || "", due: data.goal_due || "", exam: data.exam_date || "" });
  }, [groupId]);
  useEffect(() => { load(); }, [load]);

  async function call(fn, args, ok) {
    const { error } = await createClient().rpc(fn, args);
    setMessage(error ? error.message : ok);
    if (!error) await load();
  }

  if (!plan) return null;
  const field = (key, label, type) => (
    <label style={{ display: "block" }}>
      {label} <input type={type} min={type === "number" ? 1 : undefined} max={type === "number" ? 100 : undefined} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );

  return (
    <section>
      <h2>Group goal</h2>
      <p>Group streak: {plan.streak} {plan.streak === 1 ? "day" : "days"}</p>
      {plan.days_to_exam >= 0 && plan.exam_date && <p>Exam in {plan.days_to_exam} {plan.days_to_exam === 1 ? "day" : "days"}</p>}
      {plan.goal_topics && <p>Pass the first {plan.goal_topics} topics{plan.goal_due && ` by ${new Date(plan.goal_due).toLocaleDateString()}`}</p>}
      {message && <p role="status">{message}</p>}
      <ul className="card" style={{ paddingLeft: 36 }}>
        {(plan.members || []).map((m) => (
          <li key={m.id}>
            {m.name}{plan.goal_topics && `: ${m.done} of ${plan.goal_topics}`}{" "}
            {m.quiet && !m.me && <button className="btn btn-sm btn-outline" onClick={() => call("group_nudge", { p_group: groupId, p_to: m.id }, "Nudge sent")}>Nudge</button>}
          </li>
        ))}
      </ul>
      <details className="card">
        <summary>Set goal and exam date</summary>
        {field("topics", "Number of topics", "number")}
        {field("due", "Finish by", "date")}
        {field("exam", "Exam date", "date")}
        <button className="btn btn-sm" onClick={() => call("group_plan_set", { p_group: groupId, p_topics: Number(form.topics) || null, p_due: form.due || null, p_exam: form.exam || null }, "Saved")}>Save</button>
      </details>
    </section>
  );
}
