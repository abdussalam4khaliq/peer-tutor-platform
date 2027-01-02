import ReferralList from "@/components/referral-list";
import GettingStarted from "@/components/getting-started";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import ReferralShare from "@/components/referral-share";
import { formatDate, formatPoints } from "@/lib/format";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/site";
import PageGuide from "@/components/page-guide";

export default async function DashboardPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile) redirect("/complete-profile");

  if (profile.role !== "admin" && profile.role !== "super_admin" && !profile.department_id) {
    const { data: pendingRequest } = await supabase
      .from("structure_requests")
      .select("*")
      .eq("requester_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    return (
      <main className="app-container app-container--narrow">
        <AppHeader profile={profile} />
        <h1>Welcome, {profile.full_name}</h1>
        <PageGuide page="dashboard" />
        {pendingRequest?.status === "pending" && (
          <p>
            We&apos;re setting up <strong>{pendingRequest.requested_school}</strong> ({pendingRequest.requested_faculty} — {pendingRequest.requested_department}) for you.
            This usually takes a day or two — check back soon.
          </p>
        )}
        {pendingRequest?.status === "rejected" && (
          <p>
            Your request wasn&apos;t approved: {pendingRequest.admin_note || "no reason given"}.{" "}
            <a href="/set-department">Choose a different department</a>, or email{" "}
            <a href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a>.
          </p>
        )}
        {pendingRequest?.status !== "pending" && !pendingRequest && (
          <>
            <p>
              Your account doesn&apos;t have a department yet, so we can&apos;t show you your school&apos;s notes. It
              only takes a minute to fix.
            </p>
            <p>
              <a className="btn" href="/set-department">
                Choose your department
              </a>
            </p>
          </>
        )}
      </main>
    );
  }

  const isAdmin = profile.role === "admin" || profile.role === "super_admin";
  const now = new Date();

  const { data: stats } = isAdmin
    ? { data: null }
    : await supabase.from("student_stats").select("*").eq("student_id", user.id).maybeSingle();

  const { data: credits } = await supabase.from("referral_credits").select("reward_days").eq("referrer_id", user.id);
  const totalDays = (credits || []).reduce((sum, c) => sum + Number(c.reward_days || 0), 0);

  // ---- learning: school note courses the student has tested on or uploaded to ----
  let courseCards = [];
  if (!isAdmin) {
    const { data: schoolId } = await supabase.rpc("current_user_school_id");
    if (schoolId) {
      const [{ data: courses }, { data: topics }, { data: attempts }, { data: uploads }] = await Promise.all([
        supabase.from("school_courses").select("id, code, title").eq("school_id", schoolId).order("code"),
        supabase.from("school_topics").select("id, school_course_id, title, order_index").order("order_index"),
        supabase
          .from("school_test_attempts")
          .select("school_topic_id, passed, submitted_at")
          .eq("profile_id", user.id)
          .eq("status", "submitted"),
        supabase.from("note_sources").select("school_course_id, created_at").eq("uploader_id", user.id),
      ]);

      const cards = (courses || []).map((course) => {
        const list = (topics || []).filter((t) => t.school_course_id === course.id);
        const ids = new Set(list.map((t) => t.id));
        const mine = (attempts || []).filter((a) => ids.has(a.school_topic_id));
        const passed = new Set(mine.filter((a) => a.passed).map((a) => a.school_topic_id));
        const dates = [
          ...mine.map((a) => a.submitted_at),
          ...(uploads || []).filter((u) => u.school_course_id === course.id).map((u) => u.created_at),
        ].filter(Boolean);
        return {
          course,
          total: list.length,
          passedCount: passed.size,
          nextTopic: list.find((t) => !passed.has(t.id)),
          lastActivity: dates.sort().pop() || "",
        };
      });
      // the student's own courses first; a new student sees courses that already have notes
      const active = cards.filter((c) => c.lastActivity).sort((a, b) => (a.lastActivity < b.lastActivity ? 1 : -1));
      courseCards = (active.length ? active : cards.filter((c) => c.total > 0)).slice(0, 6);
    }
  }
  const hasActivity = courseCards.some((c) => c.lastActivity);

  // ---- latest notifications ----
  const { data: recentNotifications } = await supabase
    .from("notifications")
    .select("id, title, body, link, read, created_at")
    .eq("profile_id", user.id)
    .order("created_at", { ascending: false })
    .limit(4);

  const firstName = (profile.full_name || "").trim().split(/\s+/)[0] || "there";
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { hour: "numeric", hour12: false, timeZone: "Africa/Lagos" }).format(now)
  );
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const streak = Number(stats?.current_streak || 0);
  const league = stats?.current_league || "bronze";

  return (
    <main className="app-container app-container--wide">
      <AppHeader profile={profile} />

      {/* ---------- hero ---------- */}
      <section className="dash-hero">
        <div>
          <p className="dash-hero__eyebrow">{profile.school}</p>
          <h1 className="dash-hero__title">{greeting}, {firstName}</h1>
          <PageGuide page="dashboard" />
          <p className="dash-hero__sub">
            {isAdmin
              ? "Here's your admin overview."
              : streak > 0
                ? `🔥 ${streak}-day streak. Do something today to keep it alive.`
                : "Pass a topic test today to start a streak."}
          </p>
        </div>
        {isAdmin && <a className="btn btn-sm" href="/admin">Open admin panel</a>}
      </section>

      {!isAdmin && (
        <section className="dash-stats" aria-label="Your stats">
          <div className="stat-tile">
            <span className="stat-tile__label">EXP this week</span>
            <span className="stat-tile__value">{formatPoints(stats?.period_exp || 0)}</span>
          </div>
          <div className="stat-tile">
            <span className="stat-tile__label">Day streak</span>
            <span className="stat-tile__value">🔥 {streak}</span>
          </div>
          <div className="stat-tile">
            <span className="stat-tile__label">League</span>
            <span className="stat-tile__value" style={{ textTransform: "capitalize" }}>{league}</span>
          </div>
        </section>
      )}

      {!isAdmin && <GettingStarted />}

      {/* ---------- learning ---------- */}
      {!isAdmin && (
        <section className="dash-section dash-section--student">
          <div className="dash-section__head">
            <h2>{hasActivity ? "Continue learning" : "Start learning"}</h2>
            <a href="/notes" style={{ fontSize: 13 }}>All school notes</a>
          </div>

          {courseCards.length === 0 ? (
            <div className="tile-card">
              <p style={{ margin: "0 0 12px" }}>No notes at your school yet. Add a course and upload the first ones.</p>
              <a className="btn btn-sm" href="/notes">Open school notes</a>
            </div>
          ) : (
            <div className="dash-cards">
              {courseCards.map((c) => (
                <article key={c.course.id} className="tile-card">
                  <h3>{c.course.code}</h3>
                  <p className="tile-card__sub">{c.course.title}</p>
                  <div className="bar"><span style={{ width: `${c.total ? Math.round((c.passedCount / c.total) * 100) : 0}%` }} /></div>
                  <p className="tile-card__meta">
                    {c.total ? `${c.passedCount} of ${c.total} topics passed` : "No topics yet"}
                    {c.nextTopic && <> · next: {c.nextTopic.title}</>}
                  </p>
                  <div className="action-row">
                    <a className="btn btn-sm" href={`/notes/${c.course.id}`}>Open notes</a>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ---------- quizzes + notifications ---------- */}
      <div>
        <section>
          <div className="dash-section__head" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Recent notifications</h2>
            <a href="/notifications" style={{ fontSize: 13 }}>View all</a>
          </div>
          {(recentNotifications || []).length === 0 ? (
            <div className="tile-card"><p style={{ margin: 0, color: "var(--ink-600)" }}>Nothing new yet.</p></div>
          ) : (
            recentNotifications.map((n) => (
              <a key={n.id} className="list-row" href={n.link || "/notifications"}>
                <span>
                  <strong>{!n.read && <span className="dot" aria-label="unread" />}{n.title}</strong>
                  {n.body && <small>{n.body}</small>}
                </span>
                <small>{formatDate(n.created_at)}</small>
              </a>
            ))
          )}
        </section>
      </div>

      {/* ---------- shortcuts ---------- */}
      <h2>Shortcuts</h2>
      <div className="quick-grid">
        {isAdmin && <a href="/admin">Admin panel</a>}
        <a href="/notes">School notes</a>
        <a href="/planner">Study planner</a>
        <a href="/groups">Study groups</a>
        <a href="/progress">My progress</a>
        <a href="/premium">Premium</a>
        <a href="/leaderboards">Leaderboards</a>
        <a href="/leagues">Leagues</a>
        <a href="/tournaments">Tournaments</a>
      </div>

      {/* ---------- referral ---------- */}
      <h2>Invite a friend</h2>
      <div className="card">
        <div className="field-row">
          <span className="field-row__label">Your code</span>
          <span className="field-row__value" style={{ fontFamily: "var(--font-mono)" }}>
            {profile.referral_code || "—"}
          </span>
        </div>
        <div className="field-row">
          <span className="field-row__label">Referral premium days earned</span>
          <span className="field-row__value">{totalDays}</span>
        </div>
        <p style={{ fontSize: 13, margin: "8px 0 0" }}>
          When someone you invited buys their first premium pass, you earn premium days.
        </p>
      </div>
      <ReferralShare referralCode={profile.referral_code} />
      <ReferralList />
    </main>
  );
}
