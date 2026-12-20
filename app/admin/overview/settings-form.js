"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// field: [column, label, help text, minimum, maximum]
const GROUPS = [
  {
    title: "Uploads",
    fields: [
      ["free_monthly_uploads", "Free uploads per month", "For students with no paid pass.", 0, 500],
      ["paid_uploads_per_course", "Uploads per month for each paid course", "A student with 3 paid courses gets 3 times this, up to the cap below.", 0, 500],
      ["premium_monthly_uploads", "Upload cap per month for paid students", "The most a paid student can upload in a month, however many courses they pay for.", 0, 1000],
      ["pdf_upload_weight", "A PDF counts as this many uploads", "PDFs cost more to read than photos.", 1, 20],
    ],
  },
  {
    title: "Rewards for adding notes",
    fields: [
      ["upload_reward_days", "Premium days per helpful upload", "Earned days work on every course.", 0, 30],
      ["upload_reward_monthly_cap_days", "Most premium days earned from uploads per month", "", 0, 365],
      ["note_upload_exp", "EXP per helpful upload", "", 0, 1000],
    ],
  },
  {
    title: "Referrals",
    fields: [
      ["referral_premium_days", "Premium days when a friend buys their first pass", "The inviter earns these.", 0, 365],
      ["referral_monthly_cap_days", "Most referral days one person can earn per month", "", 0, 3650],
    ],
  },
  {
    title: "Tests",
    fields: [
      ["school_test_questions", "Questions per test", "", 3, 30],
      ["school_test_pass_percent", "Pass mark (%)", "", 1, 100],
      ["school_test_exp_per_question", "EXP per correct answer", "A topic already passed pays a fifth.", 0, 100],
    ],
  },
  {
    title: "Moderation",
    fields: [["report_hide_threshold", "Reports that hide a contribution automatically", "Reports from different students.", 1, 50]],
  },
  {
    title: "Money",
    fields: [["usd_to_ngn", "Naira per US dollar", "Used only to show AI cost in naira. Include your dollar card charges.", 1, 100000]],
  },
];

export default function SettingsForm({ settings }) {
  const router = useRouter();
  const supabase = createClient();

  const initial = {};
  GROUPS.forEach((g) => g.fields.forEach(([key]) => (initial[key] = settings?.[key] ?? "")));

  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    const update = {};
    for (const group of GROUPS) {
      for (const [key, label, , min, max] of group.fields) {
        const value = Number(form[key]);
        if (!Number.isFinite(value) || value < min || value > max) {
          setError(`${label}: enter a number between ${min} and ${max}.`);
          return;
        }
        update[key] = key === "usd_to_ngn" ? value : Math.floor(value);
      }
    }

    setBusy(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();
    const { error: saveError } = await supabase
      .from("site_settings")
      .update({ ...update, updated_by: user.id, updated_at: new Date().toISOString() })
      .eq("id", true);
    setBusy(false);

    if (saveError) {
      setError(saveError.message);
      return;
    }
    setSuccess(true);
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {GROUPS.map((group) => (
        <div key={group.title}>
          <p style={{ margin: "0 0 8px", fontWeight: 600 }}>{group.title}</p>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: 12 }}>
            {group.fields.map(([key, label, help]) => (
              <label key={key}>
                {label}
                <input
                  type="number"
                  step={key === "usd_to_ngn" ? "0.01" : "1"}
                  value={form[key]}
                  onChange={(e) => setForm({ ...form, [key]: e.target.value })}
                />
                {help && <span style={{ fontSize: 12, color: "var(--ink-600)" }}>{help}</span>}
              </label>
            ))}
          </div>
        </div>
      ))}

      {error && <p style={{ color: "red", margin: 0 }}>{error}</p>}
      {success && <p style={{ color: "var(--moss)", margin: 0 }}>Settings saved.</p>}

      <button type="submit" className="btn btn-sm" disabled={busy} style={{ alignSelf: "flex-start" }}>
        {busy ? "Saving..." : "Save settings"}
      </button>
    </form>
  );
}
