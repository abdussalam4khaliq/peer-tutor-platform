"use client";

import { useState } from "react";

function naira(n) {
  return `₦${Number(n).toLocaleString("en-NG")}`;
}

export default function PlanPicker({ plans, courses, initialCourseId }) {
  const [planId, setPlanId] = useState(plans[0]?.id || null);
  const [selected, setSelected] = useState(
    initialCourseId && courses.some((c) => c.id === initialCourseId) ? [initialCourseId] : []
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const plan = plans.find((p) => p.id === planId);

  function toggle(id) {
    setError(null);
    setSelected((cur) => {
      if (cur.includes(id)) return cur.filter((x) => x !== id);
      if (plan && cur.length >= plan.course_count) {
        setError(
          plan.course_count === 1
            ? "This plan covers one course. Untick the other one first, or choose a bigger plan."
            : `This plan covers up to ${plan.course_count} courses.`
        );
        return cur;
      }
      return [...cur, id];
    });
  }

  function choosePlan(id) {
    setError(null);
    setPlanId(id);
    const next = plans.find((p) => p.id === id);
    // keep only as many courses as the new plan allows
    setSelected((cur) => cur.slice(0, next?.course_count || 1));
  }

  async function pay() {
    setError(null);
    if (!plan) return;
    if (selected.length === 0) {
      setError("Pick the course you want premium on.");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/premium/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId: plan.id, schoolCourseIds: selected }),
      });
      const data = await res.json();
      if (!res.ok || !data.authorization_url) {
        setError(data.error || "Couldn't start the payment. Please try again.");
        setBusy(false);
        return;
      }
      window.location.href = data.authorization_url;
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <div>
      <h2>1. Choose a plan</h2>
      {plans.map((p) => (
        <label
          key={p.id}
          className="card"
          style={{
            display: "flex",
            gap: 12,
            alignItems: "flex-start",
            cursor: "pointer",
            borderColor: planId === p.id ? "var(--moss, green)" : undefined,
          }}
        >
          <input
            type="radio"
            name="plan"
            checked={planId === p.id}
            onChange={() => choosePlan(p.id)}
            style={{ width: "auto", marginTop: 4 }}
          />
          <span style={{ flex: 1 }}>
            <strong>{p.name}</strong> — {naira(p.price_naira)}
            <br />
            <span style={{ fontSize: 14, color: "var(--ink-600)" }}>{p.description}</span>
            {p.seats > 1 && (
              <>
                <br />
                <span style={{ fontSize: 13, color: "var(--ink-600)" }}>
                  That&apos;s about {naira(Math.round(p.price_naira / p.seats))} each if all {p.seats} of you join.
                </span>
              </>
            )}
          </span>
        </label>
      ))}

      <h2>2. Choose {plan?.course_count === 1 ? "your course" : `your courses (up to ${plan?.course_count})`}</h2>
      {courses.length === 0 && (
        <p>
          Your school has no courses yet. <a href="/notes">Add one in School notes</a> first.
        </p>
      )}
      {courses.map((c) => (
        <label key={c.id} style={{ display: "flex", alignItems: "center", gap: 8, margin: "6px 0" }}>
          <input
            type="checkbox"
            checked={selected.includes(c.id)}
            onChange={() => toggle(c.id)}
            style={{ width: "auto" }}
          />
          {c.code} — {c.title}
        </label>
      ))}
      {plan && plan.course_count > 1 && selected.length > 0 && selected.length < plan.course_count && (
        <p style={{ fontSize: 13, color: "var(--ink-600)" }}>
          You can fill the other {plan.course_count - selected.length} slot
          {plan.course_count - selected.length === 1 ? "" : "s"} later from this page.
        </p>
      )}

      {error && <p style={{ color: "red" }}>{error}</p>}

      <button type="button" className="btn" onClick={pay} disabled={busy || !plan || courses.length === 0}>
        {busy ? "Opening checkout..." : plan ? `Pay ${naira(plan.price_naira)} with Paystack` : "Pay"}
      </button>
      <p style={{ fontSize: 13, color: "var(--ink-600)" }}>
        You can pay by card, bank transfer or USSD. Paystack may add a small processing fee at checkout, so the amount
        you pay can be a little more than the plan price. Your premium switches on as soon as the payment is confirmed.
      </p>
    </div>
  );
}
