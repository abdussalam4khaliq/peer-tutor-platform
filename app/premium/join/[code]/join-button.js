"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function JoinButton({ code }) {
  const router = useRouter();
  const supabase = createClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function join() {
    setBusy(true);
    setError(null);
    const { error: rpcError } = await supabase.rpc("join_premium_group", { p_code: code });
    if (rpcError) {
      setBusy(false);
      setError(rpcError.message);
      return;
    }
    router.push("/premium");
    router.refresh();
  }

  return (
    <div>
      <button type="button" className="btn" onClick={join} disabled={busy}>
        {busy ? "Joining..." : "Join this group pass"}
      </button>
      {error && <p style={{ color: "red" }}>{error}</p>}
    </div>
  );
}
