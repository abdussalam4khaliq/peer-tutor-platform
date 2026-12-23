"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import SchoolPicker from "@/components/school-picker";

export default function SetDepartmentForm() {
  const router = useRouter();
  const supabase = createClient();

  const [pickerValue, setPickerValue] = useState({ departmentId: "", schoolName: "", departmentName: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const isRequest = pickerValue.mode === "request";

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setBusy(true);

    const { error: rpcError } = isRequest
      ? await supabase.rpc("request_my_structure", {
          p_school: pickerValue.schoolName,
          p_faculty: pickerValue.facultyName,
          p_department: pickerValue.departmentName,
        })
      : await supabase.rpc("set_my_department", { p_department: pickerValue.departmentId });

    setBusy(false);
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    router.push("/dashboard");
    router.refresh();
  }

  const ready = isRequest ? Boolean(pickerValue.departmentName) : Boolean(pickerValue.departmentId);

  return (
    <form onSubmit={handleSubmit} className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <SchoolPicker onChange={setPickerValue} />
      {error && <p style={{ color: "red", margin: 0 }}>{error}</p>}
      <button type="submit" className="btn" disabled={busy || !ready} style={{ alignSelf: "flex-start" }}>
        {busy ? "Saving..." : isRequest ? "Send my request" : "Save my department"}
      </button>
    </form>
  );
}
