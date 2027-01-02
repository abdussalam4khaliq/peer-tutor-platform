import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";

export const dynamic = "force-dynamic";

function Card({ href, title, text, badge }) {
  return (
    <a href={href} className="card admin-link-card">
      <div className="admin-link-card__top">
        <strong>{title}</strong>
        {badge ? <span className="badge badge-amber">{badge}</span> : null}
      </div>
      <p>{text}</p>
    </a>
  );
}

export default async function AdminPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) {
    redirect("/dashboard");
  }

  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const [
    { count: orderAttention },
    { count: noteReports },
    { count: failedJobs },
    { count: accountReports },
    { count: bugs },
    { count: structureRequests },
    { data: legacy },
  ] = await Promise.all([
    supabase
      .from("premium_orders")
      .select("id", { count: "exact", head: true })
      .is("reviewed_at", null)
      .or("status.eq.failed,note.not.is.null"),
    supabase.from("content_reports").select("id", { count: "exact", head: true }).eq("status", "open"),
    supabase
      .from("note_jobs")
      .select("id", { count: "exact", head: true })
      .eq("status", "failed")
      .gte("processed_at", weekAgo),
    supabase.from("reports").select("id", { count: "exact", head: true }).eq("status", "open"),
    supabase.from("bug_reports").select("id", { count: "exact", head: true }).neq("status", "resolved"),
    supabase.from("structure_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
    supabase.rpc("admin_legacy_balances"),
  ]);

  const legacyOwed = (legacy || []).reduce((sum, r) => sum + Number(r.owed), 0);
  const n = (count, word) => (count > 0 ? `${count} ${word}` : null);

  return (
    <main className="app-container app-container--wide">
      <AppHeader profile={profile} />
      <h1>Admin panel</h1>
      <p className="lede-sm">Everything you need to run Coursemate, grouped by what you are doing.</p>

      <h2>Money</h2>
      <div className="admin-grid">
        <Card
          href="/admin/payments"
          title="Premium orders"
          text="Every Paystack checkout: paid, pending, failed or refunded. Fix mismatches and mark refunds."
          badge={n(orderAttention, "need a look")}
        />
        <Card
          href="/admin/finance"
          title="Finance"
          text="Revenue, Paystack fees, refunds, AI cost and expenses by month, with your net result."
          badge={legacyOwed > 0 ? `₦${legacyOwed.toLocaleString()} old balances` : null}
        />
        <Card
          href="/admin/plans"
          title="Plans & prices"
          text="Change what each premium plan costs, switch plans on or off, or add a new one."
        />
      </div>

      <h2>Students</h2>
      <div className="admin-grid">
        <Card
          href="/admin/users"
          title="Users"
          text="Find a student, see their passes, orders and usage, give premium days, suspend an account."
        />
        <Card
          href="/admin/reports"
          title="Account reports"
          text="Reports filed against student accounts."
          badge={n(accountReports, "open")}
        />
        <Card href="/admin/content-reports" title="Forum and voice reports" text="Reported forum posts and voice notes." />
        <Card href="/admin/tasks" title="Reward tasks" text="Timed tasks that earn students premium days." />
        <Card href="/admin/shared-courses" title="Shared courses" text="Match the same course across schools." />
        <Card href="/admin/past-papers" title="Past papers" text="Approve uploaded past questions." />
        <Card href="/calendar" title="School calendars" text="See every school's events, check disputed dates and mark official ones." />
        <Card href="/admin/videos" title="Video guides" text="Add how-to videos to the Help page." />
        <Card href="/admin/emails" title="Email students" text="Write to everyone who has an account." />
        <Card href="/admin/bug-reports" title="Bug reports" text="Bugs and requests from users." badge={n(bugs, "open")} />
      </div>

      <h2>Content</h2>
      <div className="admin-grid">
        <Card
          href="/admin/note-reports"
          title="School notes moderation"
          text="Reported topics, hide or rebuild notes, merge duplicates, background jobs."
          badge={n(noteReports, "reports") || n(failedJobs, "failed jobs")}
        />
        <Card
          href="/admin/content"
          title="Schools & courses"
          text="Schools, faculties, departments, and the courses students study."
        />
        <Card
          href="/admin/structure-requests"
          title="School and department requests"
          text="New schools or departments students asked for at signup."
          badge={n(structureRequests, "pending")}
        />
        <Card
          href="/admin/ai-usage"
          title="AI usage"
          text="Tokens and cost of reading uploads, writing questions and flashcards."
        />
      </div>

      <h2>Community and settings</h2>
      <div className="admin-grid">
        <Card
          href="/admin/tournaments"
          title="Tournaments"
          text="Create tournaments and track prize distribution for winners."
        />
        <Card
          href="/admin/overview"
          title="Overview & settings"
          text="Key numbers for the whole platform, and the limits and rewards you can change."
        />
        {profile.role === "super_admin" && (
          <Card href="/admin/admins" title="Manage admins" text="Promote users to admin, or demote existing admins." />
        )}
      </div>
    </main>
  );
}
