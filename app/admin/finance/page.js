import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import { formatDate } from "@/lib/format";
import ManualEntryForm from "./manual-entry-form";
import SettleButton from "./settle-button";

export const dynamic = "force-dynamic";

const TZ = "Africa/Lagos";
const naira = (n) => `₦${Math.round(Number(n || 0)).toLocaleString("en-NG")}`;
const monthKey = (value) => new Date(value).toLocaleDateString("en-CA", { timeZone: TZ }).slice(0, 7);
const monthLabel = (key) =>
  new Date(`${key}-15T12:00:00Z`).toLocaleDateString("en-NG", { month: "long", year: "numeric", timeZone: "UTC" });

const TYPE_LABEL = {
  revenue: "Course payment (tutor era)",
  withdrawal_payout: "Withdrawal payout (tutor era)",
  manual_expense: "Expense",
  manual_income: "Other income",
};

export default async function FinancePage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) {
    redirect("/dashboard");
  }

  async function addManualEntry(formData) {
    "use server";
    const type = formData.get("type");
    if (type !== "manual_expense" && type !== "manual_income") return;
    const amount = Number(formData.get("amount"));
    if (!Number.isFinite(amount) || amount <= 0) return;
    const sb = await createClient();
    const {
      data: { user: admin },
    } = await sb.auth.getUser();
    await sb.from("site_ledger").insert({
      type,
      amount: type === "manual_expense" ? -Math.abs(amount) : Math.abs(amount),
      description: String(formData.get("description") || "").trim() || null,
      created_by: admin.id,
    });
    revalidatePath("/admin/finance");
  }

  const [{ data: orders }, { data: ai }, { data: ledger }, { data: settings }, { data: legacy }] = await Promise.all([
    supabase
      .from("premium_orders")
      .select("amount_kobo, fee_kobo, status, paid_at, created_at")
      .in("status", ["success", "refunded"])
      .limit(10000),
    supabase.from("ai_usage").select("cost_usd, created_at").limit(50000),
    supabase
      .from("site_ledger")
      .select("id, type, amount, description, created_at, creator:profiles(full_name)")
      .order("created_at", { ascending: false })
      .limit(500),
    supabase.from("site_settings").select("usd_to_ngn").single(),
    supabase.rpc("admin_legacy_balances"),
  ]);

  const rate = Number(settings?.usd_to_ngn || 1500);

  // one row per month
  const months = new Map();
  const row = (key) => {
    if (!months.has(key)) months.set(key, { gross: 0, refunds: 0, fees: 0, ai: 0, expenses: 0, income: 0 });
    return months.get(key);
  };

  for (const o of orders || []) {
    const r = row(monthKey(o.paid_at || o.created_at));
    const amount = Number(o.amount_kobo) / 100;
    r.gross += amount;
    if (o.status === "refunded") r.refunds += amount;
    r.fees += Number(o.fee_kobo || 0) / 100;
  }
  for (const a of ai || []) row(monthKey(a.created_at)).ai += Number(a.cost_usd || 0) * rate;
  for (const e of ledger || []) {
    if (e.type === "manual_expense") row(monthKey(e.created_at)).expenses += Math.abs(Number(e.amount));
    if (e.type === "manual_income") row(monthKey(e.created_at)).income += Number(e.amount);
  }

  const monthRows = [...months.entries()]
    .sort((a, b) => (a[0] < b[0] ? 1 : -1))
    .map(([key, r]) => ({ key, ...r, net: r.gross - r.refunds - r.fees - r.ai - r.expenses + r.income }));

  const totals = monthRows.reduce(
    (t, r) => ({
      gross: t.gross + r.gross,
      refunds: t.refunds + r.refunds,
      fees: t.fees + r.fees,
      ai: t.ai + r.ai,
      expenses: t.expenses + r.expenses,
      income: t.income + r.income,
      net: t.net + r.net,
    }),
    { gross: 0, refunds: 0, fees: 0, ai: 0, expenses: 0, income: 0, net: 0 }
  );

  const tutorEraRevenue = (ledger || []).filter((e) => e.type === "revenue").reduce((s, e) => s + Number(e.amount), 0);
  const legacyRows = legacy || [];
  const legacyOwed = legacyRows.reduce((s, r) => s + Number(r.owed), 0);
  const manualEntries = (ledger || []).filter((e) => e.type === "manual_expense" || e.type === "manual_income");

  return (
    <main className="app-container app-container--wide">
      <AppHeader profile={profile} />
      <p>
        <a href="/admin">← Back to admin panel</a>
      </p>
      <h1>Finance</h1>
      <p className="lede-sm">
        Premium revenue comes from Paystack orders. AI cost comes from your usage log at ₦{rate.toLocaleString()} per
        dollar (change this under Overview → Settings). Hosting, ads and other costs are the entries you add below.
      </p>

      <div className="card">
        <div className="field-row">
          <span className="field-row__label">Premium revenue (paid orders)</span>
          <span className="field-row__value">{naira(totals.gross)}</span>
        </div>
        <div className="field-row">
          <span className="field-row__label">Refunds</span>
          <span className="field-row__value">−{naira(totals.refunds)}</span>
        </div>
        <div className="field-row">
          <span className="field-row__label">Paystack fees recorded</span>
          <span className="field-row__value">−{naira(totals.fees)}</span>
        </div>
        <div className="field-row">
          <span className="field-row__label">AI cost</span>
          <span className="field-row__value">−{naira(totals.ai)}</span>
        </div>
        <div className="field-row">
          <span className="field-row__label">Your expenses</span>
          <span className="field-row__value">−{naira(totals.expenses)}</span>
        </div>
        <div className="field-row">
          <span className="field-row__label">Other income</span>
          <span className="field-row__value">{naira(totals.income)}</span>
        </div>
        <div className="field-row">
          <span className="field-row__label">
            <strong>Net result</strong>
          </span>
          <span className="field-row__value" style={{ fontSize: 20 }}>
            <strong>{naira(totals.net)}</strong>
          </span>
        </div>
      </div>

      <h2>By month</h2>
      {monthRows.length === 0 && <p>Nothing recorded yet.</p>}
      <div style={{ overflowX: "auto" }}>
        {monthRows.length > 0 && (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead>
              <tr style={{ textAlign: "left", borderBottom: "1px solid var(--line, #e5e5e5)" }}>
                <th style={{ padding: "6px 8px" }}>Month</th>
                <th style={{ padding: "6px 8px" }}>Revenue</th>
                <th style={{ padding: "6px 8px" }}>Refunds</th>
                <th style={{ padding: "6px 8px" }}>Fees</th>
                <th style={{ padding: "6px 8px" }}>AI</th>
                <th style={{ padding: "6px 8px" }}>Expenses</th>
                <th style={{ padding: "6px 8px" }}>Net</th>
              </tr>
            </thead>
            <tbody>
              {monthRows.map((r) => (
                <tr key={r.key} style={{ borderBottom: "1px solid var(--line, #eee)" }}>
                  <td style={{ padding: "6px 8px" }}>{monthLabel(r.key)}</td>
                  <td style={{ padding: "6px 8px" }}>{naira(r.gross)}</td>
                  <td style={{ padding: "6px 8px" }}>{naira(r.refunds)}</td>
                  <td style={{ padding: "6px 8px" }}>{naira(r.fees)}</td>
                  <td style={{ padding: "6px 8px" }}>{naira(r.ai)}</td>
                  <td style={{ padding: "6px 8px" }}>{naira(r.expenses - r.income)}</td>
                  <td style={{ padding: "6px 8px", fontWeight: 600 }}>{naira(r.net)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <h2>Add an expense or other income</h2>
      <ManualEntryForm addManualEntry={addManualEntry} />

      <h2>Your entries</h2>
      {manualEntries.length === 0 && <p>No entries yet.</p>}
      {manualEntries.slice(0, 50).map((e) => (
        <div key={e.id} className="card">
          <div className="field-row">
            <span className="field-row__label">
              {TYPE_LABEL[e.type]}
              {e.description ? ` — ${e.description}` : ""}
              <br />
              <small style={{ color: "var(--ink-600)" }}>
                {formatDate(e.created_at)}
                {e.creator?.full_name ? ` · ${e.creator.full_name}` : ""}
              </small>
            </span>
            <span className="field-row__value">{naira(e.amount)}</span>
          </div>
        </div>
      ))}

      {legacyOwed > 0 && (
        <>
          <h2>Old tutor balances still owed</h2>
          <p className="lede-sm">
            Earnings tutors and referrers made before the move to premium. Pay them by bank transfer, then close the
            balance here. This section disappears once everyone is settled.
          </p>
          {legacyRows.map((r) => {
            const hasBank = r.bank_name && r.account_number && r.account_name;
            return (
              <div key={r.profile_id} className="card">
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                  <span>
                    <strong>{r.full_name || "Unknown"}</strong>
                    <span style={{ color: "var(--ink-600)", fontSize: 13 }}>
                      {" "}
                      · {r.email} · {r.role}
                    </span>
                  </span>
                  <strong>{naira(r.owed)}</strong>
                </div>
                {hasBank ? (
                  <p style={{ margin: "8px 0 0", fontSize: 14 }}>
                    Pay to: <strong>{r.account_name}</strong> · {r.bank_name} · {r.account_number}
                  </p>
                ) : (
                  <p style={{ margin: "8px 0 0", fontSize: 14, color: "#8a5a00" }}>
                    No bank details on file for this person.
                  </p>
                )}
                <SettleButton
                  profileId={r.profile_id}
                  name={r.full_name || "this person"}
                  owed={r.owed}
                  bank={hasBank ? `${r.account_name}, ${r.bank_name} ${r.account_number}` : ""}
                />
              </div>
            );
          })}
        </>
      )}

      {tutorEraRevenue !== 0 && (
        <p style={{ fontSize: 13, color: "var(--ink-600)" }}>
          Not included above: {naira(tutorEraRevenue)} of course payments recorded in the old tutor-era ledger.
        </p>
      )}
    </main>
  );
}
