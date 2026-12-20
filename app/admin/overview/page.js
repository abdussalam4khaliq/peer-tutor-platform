import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import SettingsForm from "./settings-form";

export const dynamic = "force-dynamic";

const naira = (n) => `₦${Math.round(Number(n || 0)).toLocaleString("en-NG")}`;

function Tile({ label, value, sub }) {
  return (
    <div className="card" style={{ margin: 0 }}>
      <div style={{ fontSize: 13, color: "var(--ink-600)" }}>{label}</div>
      <div style={{ fontSize: 24, fontWeight: 600 }}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: "var(--ink-600)" }}>{sub}</div>}
    </div>
  );
}

export default async function AdminOverviewPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) {
    redirect("/dashboard");
  }

  const { data: settings } = await supabase.from("site_settings").select("*").single();

  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
  const d7 = new Date(Date.now() - 7 * 86400000).toISOString();
  const d30 = new Date(Date.now() - 30 * 86400000).toISOString();

  const [
    { count: students },
    { count: signups7 },
    { count: signups30 },
    { count: schools },
    { count: courses },
    { count: topics },
    { count: uploads30 },
    { count: tests30 },
    { count: activePasses },
    { count: paidOrders },
    { data: monthOrders },
    { data: monthAi },
    { count: openNoteReports },
    { count: pendingUploads },
    { count: failedJobs },
  ] = await Promise.all([
    supabase.from("profiles").select("id", { count: "exact", head: true }).eq("role", "student"),
    supabase.from("profiles").select("id", { count: "exact", head: true }).gte("created_at", d7),
    supabase.from("profiles").select("id", { count: "exact", head: true }).gte("created_at", d30),
    supabase.from("schools").select("id", { count: "exact", head: true }),
    supabase.from("school_courses").select("id", { count: "exact", head: true }),
    supabase.from("school_topics").select("id", { count: "exact", head: true }).eq("hidden", false),
    supabase
      .from("note_sources")
      .select("id", { count: "exact", head: true })
      .in("status", ["done", "duplicate"])
      .gte("created_at", d30),
    supabase
      .from("school_test_attempts")
      .select("id", { count: "exact", head: true })
      .eq("status", "submitted")
      .gte("submitted_at", d30),
    supabase
      .from("premium_subscriptions")
      .select("id", { count: "exact", head: true })
      .eq("status", "active")
      .gt("ends_at", now.toISOString()),
    supabase.from("premium_orders").select("id", { count: "exact", head: true }).eq("status", "success"),
    supabase.from("premium_orders").select("amount_kobo").eq("status", "success").gte("paid_at", monthStart),
    supabase.from("ai_usage").select("cost_usd").gte("created_at", monthStart).limit(20000),
    supabase.from("content_reports").select("id", { count: "exact", head: true }).eq("status", "open"),
    supabase.from("note_sources").select("id", { count: "exact", head: true }).in("status", ["pending", "processing"]),
    supabase.from("note_jobs").select("id", { count: "exact", head: true }).eq("status", "failed").gte("processed_at", d7),
  ]);

  const monthRevenue = (monthOrders || []).reduce((s, o) => s + Number(o.amount_kobo), 0) / 100;
  const aiUsd = (monthAi || []).reduce((s, r) => s + Number(r.cost_usd || 0), 0);
  const rate = Number(settings?.usd_to_ngn || 1500);
  const aiNaira = aiUsd * rate;

  return (
    <main className="app-container app-container--wide">
      <AppHeader profile={profile} />
      <p>
        <a href="/admin">← Back to admin panel</a>
      </p>
      <h1>Overview</h1>

      <h2>This month</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
        <Tile label="Premium revenue" value={naira(monthRevenue)} sub={`${(monthOrders || []).length} paid order(s)`} />
        <Tile label="AI cost" value={naira(aiNaira)} sub={`$${aiUsd.toFixed(2)} at ₦${rate.toLocaleString()} per $`} />
        <Tile
          label="Left after AI cost"
          value={naira(monthRevenue - aiNaira)}
          sub="before Paystack fees and hosting"
        />
        <Tile label="Active passes" value={activePasses || 0} sub={`${paidOrders || 0} paid orders ever`} />
      </div>

      <h2>Students and content</h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12 }}>
        <Tile label="Students" value={students || 0} sub={`+${signups7 || 0} this week · +${signups30 || 0} in 30 days`} />
        <Tile label="Schools" value={schools || 0} />
        <Tile label="Courses · topics" value={`${courses || 0} · ${topics || 0}`} />
        <Tile label="Uploads (30 days)" value={uploads30 || 0} />
        <Tile label="Tests taken (30 days)" value={tests30 || 0} />
      </div>

      <h2>Needs your attention</h2>
      <div className="card">
        <div className="field-row">
          <span className="field-row__label">Open note reports</span>
          <span className="field-row__value">
            <a href="/admin/note-reports">{openNoteReports || 0}</a>
          </span>
        </div>
        <div className="field-row">
          <span className="field-row__label">Uploads waiting to be read</span>
          <span className="field-row__value">{pendingUploads || 0}</span>
        </div>
        <div className="field-row">
          <span className="field-row__label">Failed background jobs (7 days)</span>
          <span className="field-row__value">
            <a href="/admin/note-reports">{failedJobs || 0}</a>
          </span>
        </div>
      </div>

      {profile.role === "super_admin" ? (
        <>
          <h2>Settings</h2>
          <p className="lede-sm">Limits, rewards and test rules. Changes apply straight away.</p>
          <SettingsForm settings={settings} />
        </>
      ) : (
        <p style={{ fontSize: 14, color: "var(--ink-600)" }}>Only a super admin can change the site settings.</p>
      )}
    </main>
  );
}
