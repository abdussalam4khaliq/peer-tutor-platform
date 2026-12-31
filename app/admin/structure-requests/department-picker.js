"use client";
import { useState } from "react";

const unique = (list) => [...new Set(list)].sort((a, b) => a.localeCompare(b));

// departments: [{ id, school, faculty, name }]
export default function DepartmentPicker({ departments }) {
  const [school, setSchool] = useState("");
  const [faculty, setFaculty] = useState("");
  const inSchool = departments.filter((d) => d.school === school);
  const inFaculty = inSchool.filter((d) => d.faculty === faculty).sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div style={{ display: "grid", gap: 8, flex: 1, minWidth: 200 }}>
      <select aria-label="School" value={school} onChange={(e) => { setSchool(e.target.value); setFaculty(""); }}>
        <option value="">Select school…</option>
        {unique(departments.map((d) => d.school)).map((s) => <option key={s}>{s}</option>)}
      </select>
      <select aria-label="Faculty" value={faculty} disabled={!school} onChange={(e) => setFaculty(e.target.value)}>
        <option value="">Select faculty…</option>
        {unique(inSchool.map((d) => d.faculty)).map((f) => <option key={f}>{f}</option>)}
      </select>
      {/* key clears the choice when school or faculty changes */}
      <select key={`${school}/${faculty}`} name="departmentId" aria-label="Department" disabled={!faculty} required defaultValue="">
        <option value="">Select department…</option>
        {inFaculty.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
      </select>
    </div>
  );
}
