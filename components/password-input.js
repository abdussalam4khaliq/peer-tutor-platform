"use client";
import { useState } from "react";

export default function PasswordInput(props) {
  const [shown, setShown] = useState(false);
  return (
    <div style={{ position: "relative", width: "100%" }}>
      <input {...props} type={shown ? "text" : "password"} autoCapitalize="none" autoCorrect="off" spellCheck={false} style={{ width: "100%", paddingRight: 64 }} />
      <button
        type="button"
        onClick={() => setShown(!shown)}
        aria-label={shown ? "Hide password" : "Show password"}
        style={{ position: "absolute", right: 6, top: "50%", transform: "translateY(-50%)", background: "none", border: 0, padding: 8, cursor: "pointer", color: "var(--ink-600)", fontSize: 13 }}
      >
        {shown ? "Hide" : "Show"}
      </button>
    </div>
  );
}
