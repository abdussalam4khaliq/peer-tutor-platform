"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

const MESSAGES = {
  success: "Pass activated.",
  already_processed: "That order was already active.",
  dismissed: "Closed.",
  cleared: "Marked as reviewed.",
  refunded: "Marked as refunded. The pass has been switched off.",
  already_refunded: "That order was already refunded.",
  amount_mismatch: "The amount on file doesn't fit the plan, so it was not activated.",
  invalid_status: "That order can't be changed in its current state.",
};

export default function OrderActions({ orderId, status, needsReview }) {
  const router = useRouter();
  const supabase = createClient();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);

  async function run(action, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    setBusy(true);
    setMessage(null);
    const { data, error } = await supabase.rpc("admin_resolve_premium_order", { p_order: orderId, p_action: action });
    setBusy(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    setMessage(MESSAGES[data] || String(data));
    router.refresh();
  }

  return (
    <>
      {(status === "pending" || status === "failed") && (
        <button
          type="button"
          className="btn btn-outline btn-sm"
          disabled={busy}
          onClick={() =>
            run(
              "approve",
              "Only continue if you have checked in the Paystack dashboard that this payment really was received.\n\nThis switches the pass on."
            )
          }
        >
          Approve (I checked Paystack)
        </button>
      )}
      {status === "success" && (
        <button
          type="button"
          className="btn btn-outline btn-sm"
          disabled={busy}
          onClick={() =>
            run(
              "refund",
              "Only continue AFTER you have refunded this payment in the Paystack dashboard.\n\nThis switches the pass off for the student (and any friends in a group pass)."
            )
          }
        >
          Mark refunded
        </button>
      )}
      {(status === "pending" || status === "failed") && (
        <button
          type="button"
          className="btn btn-outline btn-sm"
          disabled={busy}
          onClick={() => run("dismiss", "Close this order without activating anything?")}
        >
          Close it
        </button>
      )}
      {needsReview && status !== "pending" && status !== "failed" && (
        <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={() => run("clear_note")}>
          Mark reviewed
        </button>
      )}
      {message && <span style={{ fontSize: 13 }}>{message}</span>}
    </>
  );
}
