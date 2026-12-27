"use client";
import { useState } from "react";

// courses: [{ id, code, title, topics, mine }]
export default function CourseList({ courses }) {
  const hasMine = courses.some((c) => c.mine);
  const [tab, setTab] = useState(hasMine ? "mine" : "all");
  const [search, setSearch] = useState("");

  // searching always looks through the whole school
  const squash = (text) => text.toLowerCase().replace(/\s+/g, "");
  const query = squash(search);
  const shown = courses.filter((c) => (query ? squash(`${c.code} ${c.title}`).includes(query) : tab === "all" || c.mine));

  return (
    <>
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by course code or title" aria-label="Search courses" />
      {hasMine && !query && (
        <div className="action-row" style={{ margin: "12px 0" }}>
          {[["mine", "My department"], ["all", "All courses"]].map(([key, label]) => (
            <button key={key} type="button" className={`btn btn-sm ${tab === key ? "" : "btn-outline"}`} aria-pressed={tab === key} onClick={() => setTab(key)}>
              {label}
            </button>
          ))}
        </div>
      )}
      {shown.length === 0 && <p>No course matches. You can add it below.</p>}
      <ul style={{ listStyle: "none", padding: 0 }}>
        {shown.map((c) => (
          <li key={c.id} className="card">
            <strong>{c.code} — {c.title}</strong>
            <div style={{ fontSize: 14, color: "var(--ink-600)", margin: "4px 0 10px" }}>
              {c.topics > 0 ? `${c.topics} topic${c.topics === 1 ? "" : "s"} of notes from your schoolmates` : "No notes yet"}
            </div>
            <div className="action-row" style={{ alignItems: "center" }}>
              <span className={`badge ${c.topics > 0 ? "badge-green" : "badge-grey"}`}>{c.topics > 0 ? "Notes available" : "Be the first to add notes"}</span>
              <a href={`/notes/${c.id}`}>{c.topics > 0 ? "Open notes →" : "Add notes →"}</a>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}
