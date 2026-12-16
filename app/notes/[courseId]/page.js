import { notFound, redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import CourseReader from "@/components/course-reader";
import TopicOutline from "@/components/topic-outline";
import { sanitizeHtml } from "@/lib/sanitize";
import { formatDate } from "@/lib/format";
import OfflineStatus from "@/components/offline-status";
import UploadForm from "./upload-form";
import TopicRating from "./topic-rating";
import DeleteUploadButton from "./delete-upload-button";
import ReportButton from "./report-button";
import AutoRefresh from "../auto-refresh";
import { STATUS_LABEL, STATUS_BADGE, isBusy } from "../status";

export default async function SchoolCourseNotesPage({ params, searchParams }) {
  // Next 15+/16: params and searchParams are promises
  const { courseId } = await params;
  const query = (await searchParams) || {};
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

  const [{ data: topics }, { data: contributions }, { data: uploads }, { data: remaining }, { data: ratings }] = await Promise.all([
    supabase
      .from("school_topics")
      .select("id, title, body, learning_objectives, subtopics, contribution_count, updated_at")
      .eq("school_course_id", course.id)
      .order("order_index", { ascending: true }),
    supabase.from("note_contributions").select("contributor_id").eq("school_course_id", course.id),
    supabase
      .from("note_sources")
      .select("id, kind, status, error, created_at")
      .eq("school_course_id", course.id)
      .eq("uploader_id", user.id)
      .neq("status", "deleted")
      .order("created_at", { ascending: false })
      .limit(10),
    supabase.rpc("my_uploads_remaining"),
    supabase.rpc("school_topic_rating_summary", { p_course: course.id }),
  ]);
  const ratingByTopic = new Map((ratings || []).map((r) => [r.topic_id, r]));

  const topicList = topics || [];
  const contributorCount = new Set((contributions || []).map((c) => c.contributor_id)).size;
  const busy = (uploads || []).some((u) => isBusy(u.status));

  // Which topic to open on: ?topic=<id> if given, otherwise the first.
  let initialIndex = 0;
  if (query.topic) {
    const i = topicList.findIndex((t) => t.id === query.topic);
    if (i >= 0) initialIndex = i;
  }

  const panels = topicList.map((topic) => ({
    id: topic.id,
    title: topic.title,
    locked: false,
    passed: false,
    node: (
      <article className="card reader__topic">
        <h2 style={{ marginTop: 0 }}>{topic.title}</h2>
        <TopicOutline objectives={topic.learning_objectives} subtopics={topic.subtopics} />
        <div className="prose" dangerouslySetInnerHTML={{ __html: sanitizeHtml(topic.body) }} />
        <p style={{ fontSize: 13, color: "var(--ink-600)", margin: "16px 0 8px" }}>
          Built from {topic.contribution_count} upload{topic.contribution_count === 1 ? "" : "s"} · updated{" "}
          {formatDate(topic.updated_at)}
        </p>
        <TopicRating
          topicId={topic.id}
          avgRating={Number(ratingByTopic.get(topic.id)?.avg_rating || 0)}
          ratingCount={Number(ratingByTopic.get(topic.id)?.rating_count || 0)}
          myRating={ratingByTopic.get(topic.id)?.my_rating || null}
        />
        <div style={{ marginTop: 12 }}>
          <ReportButton topicId={topic.id} />
        </div>
      </article>
    ),
  }));

  return (
    <main className="app-container app-container--wide">
      <AppHeader profile={profile} />
      <AutoRefresh active={busy} />

      <p>
        <a href="/notes">← Back to school notes</a>
      </p>
      <h1>
        {course.code} — {course.title}
      </h1>
      <p style={{ color: "var(--ink-600)" }}>
        Notes built from uploads by students at your school
        {contributorCount > 0 ? ` · ${contributorCount} contributor${contributorCount === 1 ? "" : "s"}` : ""}
      </p>
      <p>
        <a href="#add-notes">Add your notes ↓</a>
      </p>
      <OfflineStatus />

      {topicList.length === 0 ? (
        <div className="card">
          <p style={{ margin: 0 }}>
            No notes for this course yet. Be the first: add photos or a PDF of your notes below, and they will appear
            here within a couple of minutes.
          </p>
        </div>
      ) : (
        <CourseReader topics={panels} initialIndex={initialIndex} passedCount={0} testCount={0} />
      )}

      <section id="add-notes" style={{ marginTop: 32 }}>
        <h2>Add your notes</h2>
        <UploadForm courseId={course.id} remaining={remaining ?? 0} />

        {(uploads || []).length > 0 && (
          <>
            <h3>Your uploads for this course</h3>
            {uploads.map((u) => (
              <div key={u.id} className="card">
                <p style={{ margin: 0 }}>
                  {u.kind === "pdf" ? "PDF" : "Photo"} · {formatDate(u.created_at)}{" "}
                  <span className={`badge ${STATUS_BADGE[u.status]}`}>{STATUS_LABEL[u.status]}</span>
                </p>
                {u.status === "failed" && u.error && (
                  <p style={{ fontSize: 14, color: "red", margin: "4px 0 0" }}>{u.error}</p>
                )}
                {u.status !== "processing" && (
                  <div style={{ marginTop: 8 }}>
                    <DeleteUploadButton sourceId={u.id} />
                  </div>
                )}
              </div>
            ))}
          </>
        )}
      </section>
    </main>
  );
}
