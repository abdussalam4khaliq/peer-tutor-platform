import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import { sanitizeHtml } from "@/lib/sanitize";
import UploadForm from "./upload-form";
import ReportButton from "./report-button";
import AutoRefresh from "../auto-refresh";
import { STATUS_LABEL, STATUS_BADGE, isBusy } from "../status";

export default async function SchoolCourseNotesPage({ params }) {
  const { courseId } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile) redirect("/complete-profile");

  // Row level security only returns courses from the student's own school.
  const { data: course } = await supabase
    .from("school_courses")
    .select("id, code, title")
    .eq("id", courseId)
    .maybeSingle();
  if (!course) notFound();

  const [{ data: topics }, { data: uploads }, { data: remaining }] = await Promise.all([
    supabase
      .from("school_topics")
      .select("id, title, summary, body, contribution_count, updated_at")
      .eq("school_course_id", course.id)
      .order("order_index", { ascending: true }),
    supabase
      .from("note_sources")
      .select("id, kind, status, error, created_at")
      .eq("school_course_id", course.id)
      .eq("uploader_id", user.id)
      .order("created_at", { ascending: false })
      .limit(10),
    supabase.rpc("my_uploads_remaining"),
  ]);

  const busy = (uploads || []).some((u) => isBusy(u.status));
  const topicList = topics || [];

  return (
    <main className="app-container">
      <AppHeader profile={profile} />
      <AutoRefresh active={busy} />

      <p style={{ margin: "0 0 4px" }}>
        <a href="/notes">← All courses</a>
      </p>
      <h1>
        {course.code} — {course.title}
      </h1>

      <h2>Add your notes</h2>
      <UploadForm courseId={course.id} remaining={remaining ?? 0} />

      {(uploads || []).length > 0 && (
        <>
          <h3>Your uploads for this course</h3>
          {uploads.map((u) => (
            <div key={u.id} className="card">
              <p style={{ margin: 0 }}>
                {u.kind === "pdf" ? "PDF" : "Photo"} ·{" "}
                {new Date(u.created_at).toLocaleDateString("en-NG", { day: "numeric", month: "short" })}{" "}
                <span className={`badge ${STATUS_BADGE[u.status]}`}>{STATUS_LABEL[u.status]}</span>
              </p>
              {u.status === "failed" && u.error && (
                <p style={{ fontSize: 14, color: "red", margin: "4px 0 0" }}>{u.error}</p>
              )}
            </div>
          ))}
        </>
      )}

      <h2>Notes for this course</h2>
      {topicList.length === 0 && (
        <p>No notes yet. Upload yours and they will appear here, usually within a couple of minutes.</p>
      )}

      {topicList.length > 1 && (
        <nav className="card" aria-label="Topics in this course">
          <p style={{ margin: "0 0 6px", fontWeight: 600 }}>Topics</p>
          <ol style={{ margin: 0, paddingLeft: 20 }}>
            {topicList.map((t) => (
              <li key={t.id}>
                <a href={`#topic-${t.id}`}>{t.title}</a>
              </li>
            ))}
          </ol>
        </nav>
      )}

      {topicList.map((t) => (
        <article key={t.id} id={`topic-${t.id}`} className="card">
          <h2 style={{ marginTop: 0 }}>{t.title}</h2>
          {t.summary && <p className="lede-sm">{t.summary}</p>}
          <div className="prose" dangerouslySetInnerHTML={{ __html: sanitizeHtml(t.body) }} />
          <p style={{ fontSize: 13, color: "var(--ink-600)", margin: "12px 0 8px" }}>
            Built from {t.contribution_count} upload{t.contribution_count === 1 ? "" : "s"} · updated{" "}
            {new Date(t.updated_at).toLocaleDateString("en-NG", { day: "numeric", month: "short" })}
          </p>
          <ReportButton topicId={t.id} />
        </article>
      ))}
    </main>
  );
}
