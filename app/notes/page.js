import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import NewCourseForm from "./new-course-form";
import AutoRefresh from "./auto-refresh";
import { formatDate } from "@/lib/format";
import { STATUS_LABEL, STATUS_BADGE, isBusy } from "./status";

export const metadata = { title: "School notes | Coursemate" };

export default async function NotesPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile) redirect("/complete-profile");

  const { data: schoolId } = await supabase.rpc("current_user_school_id");

  if (!schoolId) {
    return (
      <main className="app-container app-container--narrow">
        <AppHeader profile={profile} />
        <h1>School notes</h1>
        <p>
          Your account needs a department set before you can use school notes.{" "}
          <a href="/set-department">Choose your department</a>
        </p>
      </main>
    );
  }

  const [{ data: school }, { data: courses }, { data: topics }, { data: remaining }, { data: uploads }, { data: overview }] =
    await Promise.all([
      supabase.from("schools").select("name").eq("id", schoolId).maybeSingle(),
      supabase.from("school_courses").select("id, code, title").eq("school_id", schoolId).order("code"),
      supabase.from("school_topics").select("school_course_id"),
      supabase.rpc("my_uploads_remaining"),
      supabase
        .from("note_sources")
        .select("id, school_course_id, kind, status, error, created_at")
        .eq("uploader_id", user.id)
        .neq("status", "deleted")
        .order("created_at", { ascending: false })
        .limit(10),
      supabase.rpc("my_premium_overview"),
    ]);
  const passCourseIds = new Set([
    ...(overview?.owned || []).flatMap((s) => s.courses.map((c) => c.id)),
    ...(overview?.memberships || []).flatMap((s) => s.courses.map((c) => c.id)),
  ]);

  const topicCounts = new Map();
  for (const t of topics || []) {
    topicCounts.set(t.school_course_id, (topicCounts.get(t.school_course_id) || 0) + 1);
  }
  const courseById = new Map((courses || []).map((c) => [c.id, c]));
  const now = new Date();
  const isPaid = Boolean(profile.paid_until && new Date(profile.paid_until) > now) || passCourseIds.size > 0;
  const hasEarned = Boolean(profile.premium_until && new Date(profile.premium_until) > now);
  const isPremium = isPaid || hasEarned;
  const premiumEnds = [profile.paid_until, profile.premium_until].filter(Boolean).sort().pop();
  const busy = (uploads || []).some((u) => isBusy(u.status));

  return (
    <main className="app-container">
      <AppHeader profile={profile} />
      <AutoRefresh active={busy} />

      <h1>School notes</h1>
      <p className="lede-sm">
        Notes built from what students at <strong>{school?.name || "your school"}</strong> have uploaded. Add photos
        or a PDF of your lecture notes and they are merged into one set of notes per course.
      </p>

      <div className="card">
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
          <span className={`badge ${isPremium ? "badge-green" : "badge-grey"}`}>
            {passCourseIds.size > 0
              ? `Premium on ${passCourseIds.size} course${passCourseIds.size === 1 ? "" : "s"}`
              : isPaid
                ? "Premium"
                : hasEarned
                  ? "Premium (earned)"
                  : "Free plan"}
          </span>
          <span style={{ fontSize: 14 }}>
            {remaining ?? 0} upload{remaining === 1 ? "" : "s"} left this month
          </span>
          {isPremium && (
            <span style={{ fontSize: 14, color: "var(--ink-600)" }}>Premium until {formatDate(premiumEnds)}</span>
          )}
        </div>
        {!isPaid && (
          <p style={{ fontSize: 13, color: "var(--ink-600)", margin: "10px 0 0" }}>
            Each upload that adds something new earns premium days. Earned days unlock premium features, but your
            monthly upload limit only grows with a paid plan. <a href="/premium">See premium plans →</a>
          </p>
        )}
      </div>

      <h2>Courses at your school</h2>
      {(!courses || courses.length === 0) && <p>No courses yet at your school. Add the first one below.</p>}

      <ul style={{ listStyle: "none", padding: 0 }}>
        {(courses || []).map((c) => {
          const n = topicCounts.get(c.id) || 0;
          return (
            <li key={c.id} className="card">
              <strong>
                {c.code} — {c.title}
              </strong>
              <div style={{ fontSize: 14, color: "var(--ink-600)", margin: "4px 0 10px" }}>
                {n > 0 ? `${n} topic${n === 1 ? "" : "s"} of notes from your schoolmates` : "No notes yet"}
              </div>
              <div className="action-row" style={{ alignItems: "center" }}>
                <span className={`badge ${n > 0 ? "badge-green" : "badge-grey"}`}>
                  {n > 0 ? "Notes available" : "Be the first to add notes"}
                </span>
                <a href={`/notes/${c.id}`}>{n > 0 ? "Open notes →" : "Add notes →"}</a>
              </div>
            </li>
          );
        })}
      </ul>

      <h2>Add a course</h2>
      <p className="lede-sm">Can&apos;t find your course? Add it with the code your school uses.</p>
      <NewCourseForm schoolId={schoolId} />

      <h2>Your recent uploads</h2>
      {(!uploads || uploads.length === 0) && <p>You haven&apos;t uploaded anything yet.</p>}
      {(uploads || []).map((u) => {
        const c = courseById.get(u.school_course_id);
        return (
          <div key={u.id} className="card">
            <p style={{ margin: "0 0 4px" }}>
              <strong>{c ? `${c.code} — ${c.title}` : "Course"}</strong>{" "}
              <span className={`badge ${STATUS_BADGE[u.status]}`}>{STATUS_LABEL[u.status]}</span>
            </p>
            <p style={{ fontSize: 14, color: "var(--ink-600)", margin: 0 }}>
              {u.kind === "pdf" ? "PDF" : "Photo"} ·{" "}
              {formatDate(u.created_at)}
            </p>
            {u.status === "failed" && u.error && (
              <p style={{ fontSize: 14, color: "red", margin: "4px 0 0" }}>{u.error}</p>
            )}
          </div>
        );
      })}
    </main>
  );
}
