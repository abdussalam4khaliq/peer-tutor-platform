import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import PlanForm from "./plan-form";
import { TaskRow, PlanActions } from "./plan-controls";
import PageGuide from "@/components/page-guide";

export const metadata = { title: "Study planner | Coursemate" };

const TZ = "Africa/Lagos";
const DAY_MS = 86400000;
const dayKey = (value) => new Date(value).toLocaleDateString("en-CA", { timeZone: TZ });
const dayLabel = (key) =>
  new Date(`${key}T12:00:00Z`).toLocaleDateString("en-NG", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const DAY_NAMES = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default async function PlannerPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile) redirect("/complete-profile");

  const { data: schoolId } = await supabase.rpc("current_user_school_id");

  const [{ data: plans }, { data: courses }] = await Promise.all([
    supabase
      .from("study_plans")
      .select("id, exam_date, study_days, minutes_per_day, reminder_hour, school_course_id, course:school_courses(id, code, title)")
      .eq("status", "active")
      .order("exam_date", { ascending: true }),
    schoolId
      ? supabase.from("school_courses").select("id, code, title").eq("school_id", schoolId).order("code")
      : Promise.resolve({ data: [] }),
  ]);

  const planIds = (plans || []).map((p) => p.id);
  const { data: tasks } = planIds.length
    ? await supabase
        .from("study_tasks")
        .select("id, plan_id, due_date, kind, school_topic_id, minutes, done_at")
        .in("plan_id", planIds)
        .order("due_date", { ascending: true })
        .limit(2000)
    : { data: [] };

  const topicIds = [...new Set((tasks || []).map((t) => t.school_topic_id).filter(Boolean))];
  const { data: topics } = topicIds.length
    ? await supabase.from("school_topics").select("id, title").in("id", topicIds)
    : { data: [] };
  const topicTitle = new Map((topics || []).map((t) => [t.id, t.title]));

  const today = dayKey(Date.now());
  const weekEnd = dayKey(Date.now() + 7 * DAY_MS);

  const taskText = (t, courseId) => {
    const title = topicTitle.get(t.school_topic_id) || "";
    switch (t.kind) {
      case "study":
        return { label: `Study: ${title}`, href: `/notes/${courseId}?topic=${t.school_topic_id}` };
      case "revise":
        return { label: `Revise: ${title}`, href: `/notes/${courseId}?topic=${t.school_topic_id}` };
      case "test":
        return { label: `Test yourself: ${title}`, href: `/notes/${courseId}/test/${t.school_topic_id}` };
      case "flashcards":
        return { label: `Flashcards: ${title}`, href: `/notes/${courseId}/flashcards/${t.school_topic_id}` };
      default:
        return { label: "Light review before your exam", href: `/notes/${courseId}` };
    }
  };

  const automatic = (kind) => kind === "test" || kind === "flashcards";

  return (
    <main className="app-container app-container--narrow">
      <AppHeader profile={profile} />
      <h1>Study planner</h1>
      <PageGuide page="planner" />
      <p className="lede-sm">
        Tell us your exam date and how much time you have. We plan which topic to study each day, when to test yourself,
        and when to revise, putting the topics you find hardest first.
      </p>

      {(plans || []).map((plan) => {
        const list = (tasks || []).filter((t) => t.plan_id === plan.id);
        const done = list.filter((t) => t.done_at).length;
        const percent = list.length ? Math.round((done / list.length) * 100) : 0;
        const todayTasks = list.filter((t) => t.due_date === today);
        const overdue = list.filter((t) => t.due_date < today && !t.done_at);
        const upcoming = list.filter((t) => t.due_date > today && t.due_date <= weekEnd);
        const daysLeft = Math.max(Math.round((new Date(`${plan.exam_date}T12:00:00Z`) - new Date(`${today}T12:00:00Z`)) / DAY_MS), 0);
        const courseId = plan.school_course_id;

        const byDay = new Map();
        for (const t of upcoming) {
          if (!byDay.has(t.due_date)) byDay.set(t.due_date, []);
          byDay.get(t.due_date).push(t);
        }

        return (
          <div key={plan.id} className="card">
            <p style={{ margin: "0 0 4px" }}>
              <strong>
                {plan.course?.code} — {plan.course?.title}
              </strong>
            </p>
            <p style={{ margin: "0 0 8px", fontSize: 14, color: "var(--ink-600)" }}>
              Exam {dayLabel(plan.exam_date)} · {daysLeft} day{daysLeft === 1 ? "" : "s"} left · {plan.minutes_per_day} min on{" "}
              {[...plan.study_days].sort().map((d) => DAY_NAMES[d]).join(", ")}
            </p>
            <div className="reader__progress" style={{ margin: "0 0 12px" }}>
              <p>
                {done} of {list.length} tasks done ({percent}%)
              </p>
              <div className="reader__progress-bar">
                <span style={{ width: `${percent}%` }} />
              </div>
            </div>

            <p style={{ margin: "0 0 4px", fontWeight: 600 }}>Today</p>
            {todayTasks.length === 0 && (
              <p style={{ margin: "0 0 8px", fontSize: 14 }}>
                No tasks today{upcoming.length ? "." : plan.exam_date > today ? ". Enjoy the rest day." : "."}
              </p>
            )}
            {todayTasks.map((t) => {
              const info = taskText(t, courseId);
              return <TaskRow key={t.id} task={t} label={info.label} href={info.href} auto={automatic(t.kind)} />;
            })}

            {overdue.length > 0 && (
              <>
                <p style={{ margin: "12px 0 4px", fontWeight: 600, color: "#8a5a00" }}>
                  Behind ({overdue.length} task{overdue.length === 1 ? "" : "s"})
                </p>
                {overdue.slice(0, 6).map((t) => {
                  const info = taskText(t, courseId);
                  return <TaskRow key={t.id} task={t} label={info.label} href={info.href} auto={automatic(t.kind)} dueLabel={dayLabel(t.due_date)} />;
                })}
                {overdue.length > 6 && <p style={{ fontSize: 13 }}>and {overdue.length - 6} more. Rebuild your plan to spread them out.</p>}
              </>
            )}

            {byDay.size > 0 && (
              <>
                <p style={{ margin: "12px 0 4px", fontWeight: 600 }}>Coming up</p>
                {[...byDay.entries()].map(([day, items]) => (
                  <div key={day} style={{ margin: "6px 0" }}>
                    <span style={{ fontSize: 13, color: "var(--ink-600)" }}>{dayLabel(day)}</span>
                    {items.map((t) => {
                      const info = taskText(t, courseId);
                      return <TaskRow key={t.id} task={t} label={info.label} href={info.href} auto={automatic(t.kind)} compact />;
                    })}
                  </div>
                ))}
              </>
            )}

            <PlanActions planId={plan.id} reminderHour={plan.reminder_hour} hasOverdue={overdue.length > 0} />
          </div>
        );
      })}

      <h2>{(plans || []).length > 0 ? "Plan another course" : "Make a plan"}</h2>
      {!schoolId && (
        <p>
          Your account needs a department set before you can make a plan.{" "}
          <a href="/set-department">Choose your department</a>
        </p>
      )}
      {schoolId && (courses || []).length === 0 && (
        <p>
          Your school has no courses yet. <a href="/notes">Add one in School notes</a> first.
        </p>
      )}
      {schoolId && (courses || []).length > 0 && <PlanForm courses={courses} />}
    </main>
  );
}
