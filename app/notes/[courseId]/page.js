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
import TopicVideos from "./topic-videos";
import DeleteUploadButton from "./delete-upload-button";
import ReportButton from "./report-button";
import AutoRefresh from "../auto-refresh";
import { STATUS_LABEL, STATUS_BADGE, isBusy } from "../status";
import PageGuide from "@/components/page-guide";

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
    .select("global_course_id, id, code, title")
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

  // premium for THIS course (a paid pass, a group pass, earned days, or admin) unlocks retakes and the AI review
  const [{ data: premiumHere }, { data: pdfWeight }] = await Promise.all([
    supabase.rpc("is_premium_for_course", { p_school_course: course.id }),
    supabase.rpc("upload_weight", { p_kind: "pdf" }),
  ]);
  const isPremium = Boolean(premiumHere);

  // this student's finished tests for these topics, newest first
  let attemptRows = [];
  if (topicList.length > 0) {
    const { data: found } = await supabase
      .from("school_test_attempts")
      .select("school_topic_id, passed, score_percent, submitted_at")
      .eq("profile_id", user.id)
      .eq("status", "submitted")
      .in("school_topic_id", topicList.map((t) => t.id))
      .order("submitted_at", { ascending: false });
    attemptRows = found || [];
  }
  // flashcard numbers per topic (cards in the deck, how many are due for this student)
  const { data: flashSummary } = await supabase.rpc("my_flashcard_summary");
  const flashByTopic = new Map((flashSummary || []).map((f) => [f.school_topic_id, f]));
  // videos classmates added (row level security hides reported ones)
  let videoRows = [];
  if (topicList.length > 0) {
    const { data: foundVideos } = await supabase
      .from("school_topic_videos")
      .select("id, school_topic_id, youtube_id, title, added_by, hidden")
      .in("school_topic_id", topicList.map((t) => t.id))
      .order("created_at", { ascending: true });
    videoRows = (foundVideos || []).filter((v) => !v.hidden || v.added_by === user.id);
  }
  const lastAttemptByTopic = new Map();
  const passedTopics = new Set();
  for (const a of attemptRows) {
    if (!lastAttemptByTopic.has(a.school_topic_id)) lastAttemptByTopic.set(a.school_topic_id, a);
    if (a.passed) passedTopics.add(a.school_topic_id);
  }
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
    passed: passedTopics.has(topic.id),
    node: (
      <article className="card reader__topic">
        <h2 style={{ marginTop: 0 }}>{topic.title}</h2>
        <TopicOutline objectives={topic.learning_objectives} subtopics={topic.subtopics} />
        <div className="prose" dangerouslySetInnerHTML={{ __html: sanitizeHtml(topic.body) }} />
        <p style={{ fontSize: 13, color: "var(--ink-600)", margin: "16px 0 8px" }}>
          Built from {topic.contribution_count} upload{topic.contribution_count === 1 ? "" : "s"} · updated{" "}
          {formatDate(topic.updated_at)}
        </p>
        <TopicVideos
          topicId={topic.id}
          userId={user.id}
          videos={videoRows.filter((v) => v.school_topic_id === topic.id)}
        />
        <div className="card" style={{ marginTop: 16 }}>
          <p style={{ margin: "0 0 6px", fontWeight: 600 }}>Test yourself</p>
          {lastAttemptByTopic.get(topic.id) ? (
            <p style={{ margin: "0 0 10px", fontSize: 14 }}>
              Last attempt: {Number(lastAttemptByTopic.get(topic.id).score_percent)}%{" "}
              {lastAttemptByTopic.get(topic.id).passed ? "· passed ✓" : "· not passed yet"}
            </p>
          ) : (
            <p style={{ margin: "0 0 10px", fontSize: 14 }}>A short test on this topic. You need 80% to pass.</p>
          )}
          <a className="btn btn-sm" href={`/notes/${course.id}/test/${topic.id}`}>
            {lastAttemptByTopic.get(topic.id)
              ? isPremium
                ? "See results or retake →"
                : "See your results →"
              : "Take the test →"}
          </a>
          {lastAttemptByTopic.get(topic.id) && !isPremium && (
            <p style={{ fontSize: 13, color: "var(--ink-600)", margin: "10px 0 0" }}>
              Free accounts get one attempt per topic.{" "}
              <a href={`/premium?course=${course.id}`}>Get premium</a> to retake with fresh questions.
            </p>
          )}
        </div>
        <div className="card" style={{ marginTop: 16 }}>
          <p style={{ margin: "0 0 6px", fontWeight: 600 }}>Flashcards</p>
          <p style={{ margin: "0 0 10px", fontSize: 14 }}>
            {flashByTopic.get(topic.id)
              ? `${flashByTopic.get(topic.id).total_cards} cards · ${flashByTopic.get(topic.id).due_cards} due now · ${flashByTopic.get(topic.id).new_cards} new`
              : "Short cards that help you remember the key ideas. Cards you find hard come back sooner."}
          </p>
          <a className="btn btn-outline btn-sm" href={`/notes/${course.id}/flashcards/${topic.id}`}>
            {Number(flashByTopic.get(topic.id)?.due_cards) > 0
              ? `Review ${flashByTopic.get(topic.id).due_cards} due →`
              : "Study flashcards →"}
          </a>
        </div>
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
      <PageGuide page="course" />
      <p><a className="btn-secondary" href={`/notes/${course.id}/forum`}>Course forum</a>{" "}
        <a className="btn-secondary" href={`/notes/${course.id}/mock`}>Mock exam</a>{" "}
        {course.global_course_id && <a className="btn-secondary" href={`/notes/${course.id}/universal`}>All-schools forum</a>}{" "}
        {course.global_course_id && <a className="btn-secondary" href={`/notes/${course.id}/universal-note`}>Universal note</a>}</p>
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
        <CourseReader topics={panels} initialIndex={initialIndex} passedCount={passedTopics.size} testCount={topicList.length} />
      )}

      <section id="add-notes" style={{ marginTop: 32 }}>
        <p><a className="btn-secondary" href={`/notes/${course.id}/past-questions`}>Past questions</a></p>
        <h2>Add your notes</h2>
        <p className="lede-sm">Your notes are shared with your school. They may also be combined, without your name, into a universal note for students of the same course at other schools.</p>
        <UploadForm courseId={course.id} remaining={remaining ?? 0} pdfWeight={Number(pdfWeight) || 3} premium={isPremium} />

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
