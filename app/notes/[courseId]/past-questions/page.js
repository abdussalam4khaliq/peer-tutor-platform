"use client";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

const STATUS = { pending: "waiting to be read", processing: "being read", review: "waiting for admin approval", rejected: "not approved", failed: "couldn't be read. Try a clearer or shorter file" };
const TYPES = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

function Question({ q, n }) {
  const [picked, setPicked] = useState(null);
  const [shown, setShown] = useState(false);
  return (
    <fieldset className="card">
      <legend>{n}. {q.question}</legend>
      {q.options ? q.options.map((o, i) => (
        <label key={i} style={{ display: "block" }}>
          <input type="radio" style={{ width: "auto" }} checked={picked === i} onChange={() => { setPicked(i); setShown(true); }} /> {o}
          {shown && q.answer === i && " ✓"}
        </label>
      )) : (
        <>
          <textarea rows={3} style={{ width: "100%" }} placeholder="Write your answer, then compare" />
          <button type="button" className="btn btn-sm btn-outline" onClick={() => setShown(true)}>Show model answer</button>
          {shown && <p style={{ whiteSpace: "pre-wrap" }}>{q.answer}</p>}
        </>
      )}
    </fieldset>
  );
}

export default function PastQuestionsPage() {
  const { courseId } = useParams();
  const [papers, setPapers] = useState([]);
  const [year, setYear] = useState("");
  const [file, setFile] = useState(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await createClient().rpc("paper_list", { p_course: courseId });
    setPapers(data || []);
  }, [courseId]);
  useEffect(() => { load(); }, [load]);

  async function upload() {
    if (!TYPES[file.type] || file.size > 10 * 1024 * 1024) return setMessage("Use a PDF or photo under 10 MB.");
    setBusy(true);
    const db = createClient();
    const { data: { user } } = await db.auth.getUser();
    const path = `${user.id}/${crypto.randomUUID()}.${TYPES[file.type]}`;
    let { error } = await db.storage.from("note-uploads").upload(path, file, { contentType: file.type });
    if (!error) {
      ({ error } = await db.rpc("paper_add", { p_course: courseId, p_year: Number(year), p_path: path }));
      if (error) await db.storage.from("note-uploads").remove([path]);
    }
    setMessage(error ? error.message : "Uploaded. It will show for everyone once approved.");
    setBusy(false);
    await load();
  }

  return (
    <>
      <p><a href={`/notes/${courseId}`}>← Back to notes</a></p>
      <h1>Past questions</h1>
      <p className="lede-sm">Answers are written by AI and may contain mistakes, so check them against your notes.</p>
      {papers.filter((p) => p.status === "approved").map((p) => (
        <details key={p.id} className="card">
          <summary><strong>{p.year}</strong> · {p.questions.length} questions</summary>
          {p.questions.map((q, i) => <Question key={i} q={q} n={i + 1} />)}
        </details>
      ))}
      {papers.filter((p) => p.status !== "approved").map((p) => <p key={p.id}>Your {p.year} paper: {STATUS[p.status]}.</p>)}

      <h2>Upload a past paper</h2>
      <div className="card">
        <input type="number" min={1990} max={2100} placeholder="Year of the exam" value={year} onChange={(e) => setYear(e.target.value)} />
        <input type="file" accept={Object.keys(TYPES).join(",")} onChange={(e) => setFile(e.target.files[0])} />
        <button className="btn btn-sm" disabled={busy || !file || year < 1990} onClick={upload}>{busy ? "Uploading…" : "Upload"}</button>
        {message && <p role="status">{message}</p>}
      </div>
    </>
  );
}
