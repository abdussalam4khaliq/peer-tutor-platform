"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function DeleteUploadButton({ sourceId }) {
  const router = useRouter();
  const supabase = createClient();

  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function handleDelete() {
    setBusy(true);
    setError(null);

    const { data: path, error: rpcError } = await supabase.rpc("delete_my_upload", { p_source: sourceId });
    if (rpcError) {
      setBusy(false);
      setError(rpcError.message);
      return;
    }

    // remove the stored file too (best effort: the upload is already closed either way)
    if (path) await supabase.storage.from("note-uploads").remove([path]);

    setBusy(false);
    setConfirming(false);
    router.refresh();
  }

  if (!confirming) {
    return (
      <button type="button" className="btn btn-outline btn-sm" onClick={() => setConfirming(true)}>
        Delete
      </button>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start" }}>
      <p style={{ fontSize: 13, margin: 0 }}>
        Delete this upload? Its notes will be taken out of the topic, and any premium days it earned are taken back. It
        still counts toward this month&apos;s upload limit.
      </p>
      <div style={{ display: "flex", gap: 8 }}>
        <button type="button" className="btn btn-sm btn-danger" onClick={handleDelete} disabled={busy}>
          {busy ? "Deleting..." : "Yes, delete"}
        </button>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setConfirming(false)} disabled={busy}>
          Cancel
        </button>
      </div>
      {error && <p style={{ color: "red", fontSize: 13, margin: 0 }}>{error}</p>}
    </div>
  );
}
