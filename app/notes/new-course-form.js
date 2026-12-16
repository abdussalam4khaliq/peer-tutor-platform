"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function NewCourseForm({ schoolId }) {
  const router = useRouter();
  const supabase = createClient();

  const [code, setCode] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [success, setSuccess] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    setSuccess(false);

    if (!code.trim() || !title.trim()) {
      setError("Please provide both a course code and a title.");
      return;
    }

    setBusy(true);
    const {
      data: { user },
    } = await supabase.auth.getUser();

    const { error: insertError } = await supabase.from("school_courses").insert({
      school_id: schoolId,
      code: code.trim(),
      title: title.trim(),
      created_by: user.id,
    });
    setBusy(false);

    if (insertError) {
      setError(
        insertError.code === "23505"
          ? "Your school already has a course with that code."
          : "Sorry, we couldn't add that course. Please try again."
      );
      return;
    }

    setCode("");
    setTitle("");
    setSuccess(true);
    router.refresh();
  }

  return (
    <form onSubmit={handleSubmit} className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <input placeholder="Course code (e.g. PHY 101)" value={code} onChange={(e) => setCode(e.target.value)} maxLength={20} />
      <input placeholder="Course title (e.g. General Physics I)" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={160} />
      {error && <p style={{ color: "red", margin: 0 }}>{error}</p>}
      {success && <p style={{ color: "var(--moss)", margin: 0 }}>Course added.</p>}
      <button type="submit" className="btn btn-sm" disabled={busy} style={{ alignSelf: "flex-start" }}>
        {busy ? "Adding..." : "Add course"}
      </button>
    </form>
  );
}
