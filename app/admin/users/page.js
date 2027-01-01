import ReferralList from "@/components/referral-list";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import AppHeader from "@/components/app-header";
import ActionButton from "@/components/action-button";
import { formatDate, formatDateTime } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Users | Coursemate" };

const naira = (kobo) => `₦${(Number(kobo || 0) / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function grantDays(formData) {
  "use server";
  const supabase = await createClient();
  const days = Math.trunc(Number(formData.get("days")));
  const profileId = String(formData.get("profileId") || "");
  if (!UUID.test(profileId) || !Number.isFinite(days) || days === 0 || Math.abs(days) > 3650) return;
  const { error } = await supabase.rpc("admin_grant_premium_days", { p_profile: profileId, p_days: days });
  if (error) console.error("admin_grant_premium_days", error.message);
  revalidatePath("/admin/users");
}

async function setStatus(formData) {
  "use server";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  const profileId = String(formData.get("profileId") || "");
  const status = formData.get("status") === "suspended" ? "suspended" : "active";
  if (!UUID.test(profileId) || profileId === user.id) return;
  const { error } = await supabase
    .from("profiles")
    .update({
      status,
      status_reason: status === "suspended" ? String(formData.get("reason") || "").slice(0, 300) || null : null,
      status_set_by: user.id,
      status_set_at: new Date().toISOString(),
    })
    .eq("id", profileId);
  if (error) console.error("setStatus", error.message);
  revalidatePath("/admin/users");
}

export default async function AdminUsersPage({ searchParams }) {
  const sp = (await searchParams) || {};
  const q = String(sp.q || "").replace(/[,()%*\\]/g, " ").trim().slice(0, 60);
  const selectedId = UUID.test(String(sp.id || "")) ? String(sp.id) : null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) {
    redirect("/dashboard");
  }

  // The admin check above is the gate; reading any student's record needs the server key.
  const admin = createAdminClient();

  let list = admin.from("profiles").select("id, full_name, email, role, status, created_at").order("created_at", { ascending: false }).limit(25);
  if (q) list = list.or(`full_name.ilike.%${q}%,email.ilike.%${q}%`);
  const { data: results } = await list;

  let detail = null;
  if (selectedId) {
    const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString();
    const [
      { data: person },
      { data: stats },
      { data: orders },
      { data: passes },
      { data: uploads },
      { data: aiRows },
      { count: invited },
      { count: attempts },
    ] = await Promise.all([
      admin
        .from("profiles")
        .select("*, department:departments(name, faculty:faculties(name, school:schools(name)))")
        .eq("id", selectedId)
        .maybeSingle(),
      admin.from("student_stats").select("total_exp, current_streak, longest_streak").eq("student_id", selectedId).maybeSingle(),
      admin
        .from("premium_orders")
        .select("id, reference, status, amount_kobo, created_at, plan:premium_plans(name)")
        .eq("buyer_id", selectedId)
        .order("created_at", { ascending: false })
        .limit(10),
      admin
        .from("premium_course_access")
        .select("ends_at, subscription_id, course:school_courses(code, title)")
        .eq("profile_id", selectedId)
        .gt("ends_at", new Date().toISOString()),
      admin.from("note_sources").select("status").eq("uploader_id", selectedId),
      admin.from("ai_usage").select("cost_usd").eq("profile_id", selectedId).gte("created_at", monthStart).limit(5000),
      admin.from("profiles").select("id", { count: "exact", head: true }).eq("referred_by", selectedId),
      admin
        .from("school_test_attempts")
        .select("id", { count: "exact", head: true })
        .eq("profile_id", selectedId)
        .eq("status", "submitted"),
    ]);
    if (person) detail = { person, stats, orders: orders || [], passes: passes || [], uploads: uploads || [], aiRows: aiRows || [], invited: invited || 0, attempts: attempts || 0 };
  }

  const now = Date.now();
  const earnedActive = detail?.person.premium_until && new Date(detail.person.premium_until).getTime() > now;
  const paidActive = detail?.person.paid_until && new Date(detail.person.paid_until).getTime() > now;
  const dept = detail?.person.department;
  const uploadCounts = {};
  (detail?.uploads || []).forEach((u) => (uploadCounts[u.status] = (uploadCounts[u.status] || 0) + 1));
  const aiUsd = (detail?.aiRows || []).reduce((s, r) => s + Number(r.cost_usd || 0), 0);

  return (
    <main className="app-container app-container--wide">
      <AppHeader profile={profile} />
      <p>
        <a href="/admin">← Back to admin panel</a>
      </p>
      <h1>Users</h1>

      <form method="get" className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input name="q" defaultValue={q} placeholder="Search by name or email" style={{ flex: 1, minWidth: 220 }} />
        <button type="submit" className="btn btn-sm">
          Search
        </button>
      </form>

      <p style={{ fontSize: 14, color: "var(--ink-600)" }}>{q ? `Results for "${q}"` : "Newest 25 accounts"}</p>
      {(results || []).length === 0 && <p>No one found.</p>}
      {(results || []).map((r) => (
        <a
          key={r.id}
          href={`/admin/users?${q ? `q=${encodeURIComponent(q)}&` : ""}id=${r.id}#student`}
          className="card"
          style={{ display: "block", textDecoration: "none", color: "inherit", borderColor: r.id === selectedId ? "var(--moss, green)" : undefined }}
        >
          <strong>{r.full_name || "Unnamed"}</strong>{" "}
          <span style={{ fontSize: 13, color: "var(--ink-600)" }}>
            {r.email} · {r.role} · joined {formatDate(r.created_at)}
          </span>
          {r.status !== "active" && (
            <span className="badge badge-amber" style={{ marginLeft: 6 }}>
              {r.status}
            </span>
          )}
        </a>
      ))}

      {selectedId && !detail && <p>That account wasn&apos;t found.</p>}

      {detail && (
        <>
          <h2 id="student" style={{ scrollMarginTop: 90 }}>{detail.person.full_name || "Unnamed"}</h2>
          <ReferralList profileId={detail.person.id} />
          <div className="card">
            <div className="field-row">
              <span className="field-row__label">Email</span>
              <span className="field-row__value">{detail.person.email}</span>
            </div>
            <div className="field-row">
              <span className="field-row__label">Role · status</span>
              <span className="field-row__value">
                {detail.person.role} · {detail.person.status}
              </span>
            </div>
            <div className="field-row">
              <span className="field-row__label">School</span>
              <span className="field-row__value">
                {dept ? `${dept.faculty?.school?.name || "?"} · ${dept.faculty?.name || "?"} · ${dept.name}` : "Not set"}
              </span>
            </div>
            <div className="field-row">
              <span className="field-row__label">Joined</span>
              <span className="field-row__value">{formatDateTime(detail.person.created_at)}</span>
            </div>
            <div className="field-row">
              <span className="field-row__label">EXP · streak</span>
              <span className="field-row__value">
                {detail.stats?.total_exp ?? 0} · {detail.stats?.current_streak ?? 0} days (best {detail.stats?.longest_streak ?? 0})
              </span>
            </div>
            <div className="field-row">
              <span className="field-row__label">Tests taken · friends invited</span>
              <span className="field-row__value">
                {detail.attempts} · {detail.invited}
              </span>
            </div>
            <div className="field-row">
              <span className="field-row__label">Uploads</span>
              <span className="field-row__value">
                {detail.uploads.length === 0
                  ? "None"
                  : Object.entries(uploadCounts)
                      .map(([k, v]) => `${v} ${k}`)
                      .join(" · ")}
              </span>
            </div>
            <div className="field-row">
              <span className="field-row__label">AI cost this month</span>
              <span className="field-row__value">${aiUsd.toFixed(3)}</span>
            </div>
          </div>

          <h3>Premium</h3>
          <div className="card">
            {detail.passes.length === 0 && !earnedActive && !paidActive && <p style={{ margin: 0 }}>No active premium.</p>}
            {detail.passes.length > 0 && (
              <ul style={{ margin: "0 0 8px", paddingLeft: 20 }}>
                {detail.passes.map((p, i) => (
                  <li key={i}>
                    {p.course?.code} — {p.course?.title} <span style={{ color: "var(--ink-600)" }}>until {formatDate(p.ends_at)}</span>
                  </li>
                ))}
              </ul>
            )}
            {earnedActive && (
              <p style={{ margin: "0 0 4px", fontSize: 14 }}>
                Premium days (earned or given) until {formatDate(detail.person.premium_until)}
              </p>
            )}
            {paidActive && (
              <p style={{ margin: "0 0 4px", fontSize: 14 }}>Paid on all courses until {formatDate(detail.person.paid_until)}</p>
            )}
            <form action={grantDays} style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginTop: 10 }}>
              <input type="hidden" name="profileId" value={detail.person.id} />
              <input name="days" type="number" step={1} placeholder="Days (use a minus to take away)" style={{ minWidth: 240 }} required />
              <ActionButton pendingLabel="Saving..." className="btn btn-sm">
                Give or take premium days
              </ActionButton>
            </form>
            <p style={{ margin: "6px 0 0", fontSize: 12, color: "var(--ink-600)" }}>
              Days you give count as paid access on all courses and raise the upload limit. Use them for prizes, partners and
              apologies.
            </p>
          </div>

          <h3>Orders</h3>
          {detail.orders.length === 0 && <p>No premium orders.</p>}
          {detail.orders.map((o) => (
            <div key={o.id} className="card">
              <span style={{ fontSize: 14 }}>
                {o.plan?.name} · {naira(o.amount_kobo)} · {o.status} · {formatDateTime(o.created_at)}
                <br />
                <code style={{ fontSize: 12 }}>{o.reference}</code>
              </span>
            </div>
          ))}

          {detail.person.id !== user.id && detail.person.role === "student" && (
            <>
              <h3>Account</h3>
              <form action={setStatus} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                <input type="hidden" name="profileId" value={detail.person.id} />
                {detail.person.status === "active" ? (
                  <>
                    <input type="hidden" name="status" value="suspended" />
                    <input name="reason" placeholder="Reason (shown in the record)" style={{ minWidth: 260 }} />
                    <ActionButton pendingLabel="Suspending..." className="btn btn-sm btn-danger">
                      Suspend account
                    </ActionButton>
                  </>
                ) : (
                  <>
                    <input type="hidden" name="status" value="active" />
                    <span style={{ fontSize: 14 }}>
                      Suspended{detail.person.status_reason ? `: ${detail.person.status_reason}` : ""}
                    </span>
                    <ActionButton pendingLabel="Restoring..." className="btn btn-sm">
                      Restore account
                    </ActionButton>
                  </>
                )}
              </form>
            </>
          )}
        </>
      )}
    </main>
  );
}
