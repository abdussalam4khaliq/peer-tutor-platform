"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

// Controls for a pass you bought: fill empty course slots, share the invite link, remove members.
export function OwnedPassControls({ subscriptionId, inviteCode, members, freeSlots, availableCourses }) {
  const router = useRouter();
  const supabase = createClient();
  const [courseId, setCourseId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);

  async function assign() {
    if (!courseId) return;
    setBusy(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc("assign_premium_course", {
      p_subscription: subscriptionId,
      p_school_course: courseId,
    });
    setBusy(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setCourseId("");
    router.refresh();
  }

  async function removeMember(profileId) {
    setBusy(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc("remove_premium_member", {
      p_subscription: subscriptionId,
      p_member: profileId,
    });
    setBusy(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    router.refresh();
  }

  async function copyLink() {
    const link = `${window.location.origin}/premium/join/${inviteCode}`;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt("Copy this link and send it to your friends:", link);
    }
  }

  return (
    <div style={{ marginTop: 10 }}>
      {freeSlots > 0 && availableCourses.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          <p style={{ margin: "0 0 6px", fontSize: 14 }}>
            You have {freeSlots} course slot{freeSlots === 1 ? "" : "s"} left on this pass.
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <select value={courseId} onChange={(e) => setCourseId(e.target.value)} aria-label="Course to add">
              <option value="">Choose a course...</option>
              {availableCourses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.title}
                </option>
              ))}
            </select>
            <button type="button" className="btn btn-sm" onClick={assign} disabled={busy || !courseId}>
              Add course
            </button>
          </div>
          <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--ink-600)" }}>
            Once a course is added it stays on this pass, so choose carefully.
          </p>
        </div>
      )}

      {inviteCode && (
        <div>
          <p style={{ margin: "0 0 6px", fontSize: 14 }}>
            <strong>Group pass.</strong> Share this link with up to {members.seatsLeft} more classmate
            {members.seatsLeft === 1 ? "" : "s"} from your school.
          </p>
          <button type="button" className="btn btn-outline btn-sm" onClick={copyLink}>
            {copied ? "Link copied ✓" : "Copy invite link"}
          </button>

          {members.list.length > 0 && (
            <ul style={{ margin: "10px 0 0", paddingLeft: 20 }}>
              {members.list.map((m) => (
                <li key={m.profile_id} style={{ marginBottom: 4 }}>
                  {m.name}{" "}
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    onClick={() => removeMember(m.profile_id)}
                    disabled={busy}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && <p style={{ color: "red", fontSize: 14 }}>{error}</p>}
    </div>
  );
}

export function LeaveGroupButton({ subscriptionId }) {
  const router = useRouter();
  const supabase = createClient();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  async function leave() {
    setBusy(true);
    await supabase.rpc("leave_premium_group", { p_subscription: subscriptionId });
    setBusy(false);
    router.refresh();
  }

  if (!confirming) {
    return (
      <button type="button" className="btn btn-outline btn-sm" onClick={() => setConfirming(true)}>
        Leave this group pass
      </button>
    );
  }
  return (
    <span style={{ display: "inline-flex", gap: 8, alignItems: "center" }}>
      <span style={{ fontSize: 13 }}>You&apos;ll lose premium on these courses.</span>
      <button type="button" className="btn btn-sm btn-danger" onClick={leave} disabled={busy}>
        Yes, leave
      </button>
      <button type="button" className="btn btn-outline btn-sm" onClick={() => setConfirming(false)} disabled={busy}>
        Cancel
      </button>
    </span>
  );
}
