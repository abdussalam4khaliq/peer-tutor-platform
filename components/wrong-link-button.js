"use client";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function WrongLinkButton({ courseId }) {
  const [message, setMessage] = useState("");

  async function flag() {
    if (!window.confirm("Report that some of this belongs to a different course?")) return;
    const { error } = await createClient().rpc("flag_course_link", { p_course: courseId });
    setMessage(error ? error.message : "Thanks. If other students agree, the courses will be separated.");
  }

  if (message) return <p role="status">{message}</p>;
  return (
    <p>
      <button type="button" className="btn btn-sm btn-outline" onClick={flag}>This doesn&apos;t belong here</button>
    </p>
  );
}
