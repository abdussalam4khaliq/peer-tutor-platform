"use client";
import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function GroupsPage() {
  const [groups, setGroups] = useState([]);
  const [courses, setCourses] = useState([]);
  const [course, setCourse] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const db = createClient();
    db.rpc("my_groups").then(({ data }) => setGroups(data || []));
    db.rpc("current_user_school_id").then(async ({ data: school }) => {
      if (!school) return;
      const { data } = await db.from("school_courses").select("id, code").eq("school_id", school).order("code");
      setCourses(data || []);
    });
    setCode(new URLSearchParams(window.location.search).get("code") || "");
  }, []);

  async function enter(args) {
    const { data, error } = await createClient().rpc("group_enter", args);
    if (error) return setError(error.message);
    window.location.href = `/groups/${data}`;
  }

  return (
    <main className="section">
      <h1>Study groups</h1>
      {error && <p role="alert">{error}</p>}
      {groups.map((g) => <p key={g.id}><a href={`/groups/${g.id}`}>{g.name}</a></p>)}
      <h2>Join a group</h2>
      <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Invite code" />{" "}
      <button className="btn btn-sm" disabled={!code} onClick={() => enter({ p_code: code })}>Join</button>
      <h2>Start a group</h2>
      <select value={course} onChange={(e) => setCourse(e.target.value)}>
        <option value="">Choose a course</option>
        {courses.map((c) => <option key={c.id} value={c.id}>{c.code}</option>)}
      </select>{" "}
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Group name" maxLength={40} />{" "}
      <button className="btn btn-sm" disabled={!course || name.trim().length < 2} onClick={() => enter({ p_course: course, p_name: name })}>Create</button>
    </main>
  );
}
