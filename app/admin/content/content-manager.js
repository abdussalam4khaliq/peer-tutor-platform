"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

function AddForm({ placeholder, button, onAdd, busy }) {
  const [value, setValue] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!value.trim()) return;
        const ok = await onAdd(value.trim());
        if (ok) setValue("");
      }}
      style={{ display: "flex", gap: 8, flexWrap: "wrap", margin: "8px 0" }}
    >
      <input value={value} onChange={(e) => setValue(e.target.value)} placeholder={placeholder} style={{ flex: 1, minWidth: 200 }} />
      <button type="submit" className="btn btn-sm" disabled={busy}>
        {button}
      </button>
    </form>
  );
}

function RowButtons({ onRename, onDelete, busy }) {
  return (
    <span style={{ display: "inline-flex", gap: 6, marginLeft: 8 }}>
      <button type="button" className="btn btn-outline btn-sm" onClick={onRename} disabled={busy}>
        Rename
      </button>
      <button type="button" className="btn btn-outline btn-sm" onClick={onDelete} disabled={busy}>
        Delete
      </button>
    </span>
  );
}

export default function ContentManager({ schools, courses }) {
  const router = useRouter();
  const supabase = createClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function run(work) {
    setBusy(true);
    setError(null);
    const { error: err } = await work();
    setBusy(false);
    if (err) {
      setError(err.message);
      return false;
    }
    router.refresh();
    return true;
  }

  const addSchool = (name) => run(() => supabase.from("schools").insert({ name }));
  const addFaculty = (schoolId, name) => run(() => supabase.from("faculties").insert({ school_id: schoolId, name }));
  const addDepartment = (facultyId, name) => run(() => supabase.from("departments").insert({ faculty_id: facultyId, name }));

  function rename(table, id, current, label) {
    const next = window.prompt(`New name for this ${label}:`, current);
    if (!next || !next.trim() || next.trim() === current) return;
    run(() => supabase.from(table).update({ name: next.trim() }).eq("id", id));
  }

  function remove(table, id, message) {
    if (!window.confirm(message)) return;
    run(() => supabase.from(table).delete().eq("id", id));
  }

  const addCourse = (schoolId, text) => {
    // "PHY 101 General Physics I" or "PHY 101 - General Physics I"
    const match = text.match(/^(\S+\s*\d+\S*)\s*[-–:]?\s*(.+)$/);
    if (!match) {
      setError("Type the code and then the title, for example: PHY 101 General Physics I");
      return Promise.resolve(false);
    }
    return run(() => supabase.rpc("admin_add_school_course", { p_school: schoolId, p_code: match[1], p_title: match[2] }));
  };

  function editCourse(c) {
    const next = window.prompt("Course code and title, for example: PHY 101 General Physics I", `${c.code} ${c.title}`);
    if (!next) return;
    const match = next.match(/^(\S+\s*\d+\S*)\s*[-–:]?\s*(.+)$/);
    if (!match) {
      setError("Type the code and then the title, for example: PHY 101 General Physics I");
      return;
    }
    run(() => supabase.rpc("admin_update_school_course", { p_id: c.id, p_code: match[1], p_title: match[2] }));
  }

  function deleteCourse(c) {
    const message =
      c.topics > 0
        ? `Delete ${c.code}? This permanently removes its ${c.topics} topic(s), the notes, test questions, flashcards, uploads and any premium access students have on it.`
        : `Delete ${c.code}?`;
    if (!window.confirm(message)) return;
    run(() => supabase.rpc("admin_delete_school_course", { p_id: c.id }));
  }

  return (
    <div>
      {error && <p style={{ color: "red" }}>{error}</p>}

      <h2>Add a school</h2>
      <AddForm placeholder="School name" button="Add school" onAdd={addSchool} busy={busy} />

      <h2>Schools</h2>
      {schools.length === 0 && <p>No schools yet.</p>}
      {schools.map((school) => {
        const schoolCourses = courses.filter((c) => c.school_id === school.id);
        const deptCount = school.faculties.reduce((n, f) => n + f.departments.length, 0);
        return (
          <details key={school.id} className="card">
            <summary style={{ cursor: "pointer" }}>
              <strong>{school.name}</strong>{" "}
              <span style={{ fontSize: 13, color: "var(--ink-600)" }}>
                {school.faculties.length} faculties · {deptCount} departments · {schoolCourses.length} courses
              </span>
            </summary>

            <div style={{ marginTop: 10 }}>
              <RowButtons
                busy={busy}
                onRename={() => rename("schools", school.id, school.name, "school")}
                onDelete={() =>
                  remove(
                    "schools",
                    school.id,
                    `Delete ${school.name}? This removes its ${school.faculties.length} faculties, ${deptCount} departments and ${schoolCourses.length} courses. Students attached to it will need to pick a new department.`
                  )
                }
              />

              <h3>Courses students study</h3>
              {schoolCourses.length === 0 && <p style={{ fontSize: 14 }}>No courses yet.</p>}
              {schoolCourses.map((c) => (
                <div key={c.id} style={{ margin: "6px 0" }}>
                  <strong>{c.code}</strong> — {c.title}{" "}
                  <span style={{ fontSize: 13, color: "var(--ink-600)" }}>
                    {c.topics} topic{c.topics === 1 ? "" : "s"}
                  </span>
                  <RowButtons busy={busy} onRename={() => editCourse(c)} onDelete={() => deleteCourse(c)} />
                </div>
              ))}
              <AddForm
                placeholder="Code and title, e.g. PHY 101 General Physics I"
                button="Add course"
                onAdd={(text) => addCourse(school.id, text)}
                busy={busy}
              />

              <h3>Faculties and departments</h3>
              {school.faculties.map((faculty) => (
                <div key={faculty.id} style={{ margin: "10px 0", paddingLeft: 12, borderLeft: "3px solid var(--line, #e5e5e5)" }}>
                  <strong>{faculty.name}</strong>
                  <RowButtons
                    busy={busy}
                    onRename={() => rename("faculties", faculty.id, faculty.name, "faculty")}
                    onDelete={() =>
                      remove(
                        "faculties",
                        faculty.id,
                        `Delete ${faculty.name}? This also removes its ${faculty.departments.length} department(s).`
                      )
                    }
                  />
                  <ul style={{ margin: "6px 0", paddingLeft: 20 }}>
                    {faculty.departments.map((d) => (
                      <li key={d.id}>
                        {d.name}
                        <RowButtons
                          busy={busy}
                          onRename={() => rename("departments", d.id, d.name, "department")}
                          onDelete={() =>
                            remove("departments", d.id, `Delete the department ${d.name}? Students in it will need to pick a new one.`)
                          }
                        />
                      </li>
                    ))}
                  </ul>
                  <AddForm
                    placeholder={`New department in ${faculty.name}`}
                    button="Add department"
                    onAdd={(name) => addDepartment(faculty.id, name)}
                    busy={busy}
                  />
                </div>
              ))}
              <AddForm
                placeholder={`New faculty in ${school.name}`}
                button="Add faculty"
                onAdd={(name) => addFaculty(school.id, name)}
                busy={busy}
              />
            </div>
          </details>
        );
      })}
    </div>
  );
}
