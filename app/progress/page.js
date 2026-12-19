import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import { formatPoints } from "@/lib/format";

export const metadata = { title: "My progress | Coursemate" };

const TZ = "Africa/Lagos";
const PASS_MARK = 80;
const DAY_MS = 24 * 60 * 60 * 1000;

// "2026-12-18" in Nigerian time, so a late-night session counts for the right day
const dayKey = (value) => new Date(value).toLocaleDateString("en-CA", { timeZone: TZ });

export default async function ProgressPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile) redirect("/complete-profile");

  const since = new Date(Date.now() - 28 * DAY_MS).toISOString();

  const [
    { data: schoolId },
    { data: stats },
    { data: ledger },
    { data: reviewed },
    { count: uploadsAdded },
    { count: contributionCount },
    { data: legacy },
  ] = await Promise.all([
    supabase.rpc("current_user_school_id"),
    supabase.from("student_stats").select("total_exp, current_streak, longest_streak").eq("student_id", user.id).maybeSingle(),
    supabase.from("exp_ledger").select("created_at").eq("profile_id", user.id).gte("created_at", since).limit(2000),
    supabase
      .from("flashcard_progress")
      .select("last_reviewed_at")
      .eq("profile_id", user.id)
      .gte("last_reviewed_at", since)
      .limit(2000),
    supabase
      .from("note_sources")
      .select("id", { count: "exact", head: true })
      .eq("uploader_id", user.id)
      .eq("status", "done"),
    supabase.from("note_contributions").select("id", { count: "exact", head: true }).eq("contributor_id", user.id),
    supabase
      .from("enrollments")
      .select("id, course_id, course:courses(id, code, title)")
      .eq("student_id", user.id)
      .order("created_at", { ascending: false }),
  ]);

  let courses = [];
  let topics = [];
  let attempts = [];
  let flash = [];
  if (schoolId) {
    const [c, t, a, f] = await Promise.all([
      supabase.from("school_courses").select("id, code, title").eq("school_id", schoolId).order("code"),
      supabase
        .from("school_topics")
        .select("id, school_course_id, title, order_index")
        .order("order_index", { ascending: true }),
      supabase
        .from("school_test_attempts")
        .select("school_topic_id, score_percent, passed, submitted_at")
        .eq("profile_id", user.id)
        .eq("status", "submitted"),
      supabase.rpc("my_flashcard_summary"),
    ]);
    courses = c.data || [];
    topics = t.data || [];
    attempts = a.data || [];
    flash = f.data || [];
  }

  // best score and pass state per topic
  const bestScore = new Map();
  const passed = new Set();
  const activeDays = new Set();
  for (const a of attempts) {
    const score = Number(a.score_percent);
    if (!bestScore.has(a.school_topic_id) || score > bestScore.get(a.school_topic_id)) {
      bestScore.set(a.school_topic_id, score);
    }
    if (a.passed) passed.add(a.school_topic_id);
    if (a.submitted_at) activeDays.add(dayKey(a.submitted_at));
  }
  for (const r of ledger || []) activeDays.add(dayKey(r.created_at));
  for (const r of reviewed || []) if (r.last_reviewed_at) activeDays.add(dayKey(r.last_reviewed_at));

  const flashByTopic = new Map(flash.map((f) => [f.school_topic_id, f]));

  const cards = courses
    .map((course) => {
      const list = topics.filter((t) => t.school_course_id === course.id);
      if (list.length === 0) return null;
      const triedList = list.filter((t) => bestScore.has(t.id));
      const passedList = list.filter((t) => passed.has(t.id));
      const weak = triedList
        .filter((t) => !passed.has(t.id))
        .sort((x, y) => bestScore.get(x.id) - bestScore.get(y.id))
        .slice(0, 3);
      const nextTopic = list.find((t) => !passed.has(t.id));
      const average = triedList.length
        ? Math.round(triedList.reduce((n, t) => n + bestScore.get(t.id), 0) / triedList.length)
        : null;
      const dueCards = list.reduce((n, t) => n + Number(flashByTopic.get(t.id)?.due_cards || 0), 0);
      return {
        course,
        total: list.length,
        passedCount: passedList.length,
        tried: triedList.length,
        untried: list.length - triedList.length,
        average,
        weak,
        nextTopic,
        dueCards,
        percent: Math.round((passedList.length / list.length) * 100),
      };
    })
    .filter(Boolean);

  const totalDue = cards.reduce((n, c) => n + c.dueCards, 0);
  const firstDueTopic = flash.find((f) => Number(f.due_cards) > 0);
  const firstDueCourse = firstDueTopic ? courses.find((c) => c.id === firstDueTopic.school_course_id) : null;
  const weakest = cards
    .flatMap((c) => c.weak.map((t) => ({ topic: t, course: c.course, score: bestScore.get(t.id) })))
    .sort((x, y) => x.score - y.score)[0];

  const days = Array.from({ length: 28 }, (_, i) => dayKey(Date.now() - (27 - i) * DAY_MS));
  const activeCount = days.filter((d) => activeDays.has(d)).length;
  const legacyList = (legacy || []).filter((e) => e.course);

  return (
    <main className="app-container app-container--wide">
      <AppHeader profile={profile} />
      <h1>My progress</h1>

      <div className="stat-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12 }}>
        <div className="stat-tile">
          <div className="stat-tile__label">EXP</div>
          <div className="stat-tile__value">{formatPoints(stats?.total_exp || 0)}</div>
        </div>
        <div className="stat-tile">
          <div className="stat-tile__label">Streak</div>
          <div className="stat-tile__value">🔥 {stats?.current_streak || 0}</div>
        </div>
        <div className="stat-tile">
          <div className="stat-tile__label">Best streak</div>
          <div className="stat-tile__value">{stats?.longest_streak || 0}</div>
        </div>
        <div className="stat-tile">
          <div className="stat-tile__label">Notes you added</div>
          <div className="stat-tile__value">{uploadsAdded || 0}</div>
        </div>
      </div>

      <h2>Last 4 weeks</h2>
      <div className="card">
        <div style={{ display: "grid", gridTemplateColumns: "repeat(14, 1fr)", gap: 4, maxWidth: 420 }}>
          {days.map((d) => (
            <div
              key={d}
              title={`${d}${activeDays.has(d) ? " · studied" : ""}`}
              style={{
                aspectRatio: "1 / 1",
                borderRadius: 4,
                background: activeDays.has(d) ? "var(--moss, #2f7d4f)" : "var(--line, #e5e5e5)",
              }}
            />
          ))}
        </div>
        <p style={{ margin: "10px 0 0", fontSize: 14, color: "var(--ink-600)" }}>
          You studied on {activeCount} of the last 28 days. Taking a test, reviewing flashcards or adding notes all
          count.
        </p>
      </div>

      {(totalDue > 0 || weakest || cards.some((c) => c.nextTopic)) && (
        <>
          <h2>Do this next</h2>
          <div className="card">
            <ul style={{ margin: 0, paddingLeft: 20 }}>
              {totalDue > 0 && firstDueCourse && (
                <li style={{ marginBottom: 6 }}>
                  <a href={`/notes/${firstDueCourse.id}/flashcards/${firstDueTopic.school_topic_id}`}>
                    Review your {totalDue} flashcard{totalDue === 1 ? "" : "s"} due now
                  </a>
                </li>
              )}
              {weakest && (
                <li style={{ marginBottom: 6 }}>
                  <a href={`/notes/${weakest.course.id}?topic=${weakest.topic.id}`}>
                    Go back to &ldquo;{weakest.topic.title}&rdquo; in {weakest.course.code}
                  </a>{" "}
                  <span style={{ color: "var(--ink-600)" }}>(your best score is {weakest.score}%)</span>
                </li>
              )}
              {!weakest &&
                cards
                  .filter((c) => c.nextTopic)
                  .slice(0, 1)
                  .map((c) => (
                    <li key={c.course.id}>
                      <a href={`/notes/${c.course.id}?topic=${c.nextTopic.id}`}>
                        Continue {c.course.code}: {c.nextTopic.title}
                      </a>
                    </li>
                  ))}
            </ul>
          </div>
        </>
      )}

      <h2>Your courses</h2>
      {cards.length === 0 && (
        <div className="card">
          <p style={{ margin: 0 }}>
            No notes at your school yet. <a href="/notes">Open School notes</a> to add some, or take a test once topics
            appear.
          </p>
        </div>
      )}
      {cards.map((c) => (
        <div key={c.course.id} className="card">
          <p style={{ margin: "0 0 4px" }}>
            <strong>
              {c.course.code} — {c.course.title}
            </strong>
          </p>
          <div className="reader__progress" style={{ margin: "6px 0 8px" }}>
            <p>
              {c.passedCount} of {c.total} topics passed ({c.percent}%)
            </p>
            <div className="reader__progress-bar">
              <span style={{ width: `${c.percent}%` }} />
            </div>
          </div>
          <p style={{ margin: "0 0 6px", fontSize: 14, color: "var(--ink-600)" }}>
            {c.average !== null ? `Average best score ${c.average}% · ` : ""}
            {c.untried} topic{c.untried === 1 ? "" : "s"} not tried yet · pass mark {PASS_MARK}%
            {c.dueCards > 0 ? ` · ${c.dueCards} flashcard${c.dueCards === 1 ? "" : "s"} due` : ""}
          </p>
          {c.weak.length > 0 && (
            <div style={{ margin: "8px 0" }}>
              <p style={{ margin: "0 0 4px", fontSize: 14, fontWeight: 600 }}>Needs work</p>
              <ul style={{ margin: 0, paddingLeft: 20, fontSize: 14 }}>
                {c.weak.map((t) => (
                  <li key={t.id}>
                    <a href={`/notes/${c.course.id}?topic=${t.id}`}>{t.title}</a>{" "}
                    <span style={{ color: "var(--ink-600)" }}>best {bestScore.get(t.id)}%</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="action-row" style={{ marginTop: 10 }}>
            <a className="btn btn-sm" href={`/notes/${c.course.id}${c.nextTopic ? `?topic=${c.nextTopic.id}` : ""}`}>
              {c.passedCount === 0 ? "Start studying →" : c.nextTopic ? "Continue →" : "Open notes →"}
            </a>
          </div>
        </div>
      ))}

      {(contributionCount || 0) > 0 && (
        <p style={{ fontSize: 14, color: "var(--ink-600)" }}>
          Your notes have helped build {contributionCount} part{contributionCount === 1 ? "" : "s"} of your school&apos;s
          study notes. Thank you!
        </p>
      )}

      {legacyList.length > 0 && (
        <>
          <h2>Earlier courses</h2>
          {legacyList.map((e) => (
            <div key={e.id} className="card">
              <a href={`/progress/${e.course_id}`}>
                {e.course.code} — {e.course.title}
              </a>
            </div>
          ))}
        </>
      )}
    </main>
  );
}
