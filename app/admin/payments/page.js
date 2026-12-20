import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { verifyTransaction } from "@/lib/paystack";
import AppHeader from "@/components/app-header";
import ActionButton from "@/components/action-button";
import { formatDateTime } from "@/lib/format";
import OrderActions from "./order-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Premium orders | Coursemate" };

const naira = (kobo) => `₦${(Number(kobo || 0) / 100).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const HOUR = 60 * 60 * 1000;

const BADGE = { success: "badge-green", pending: "badge-amber", failed: "badge-grey", refunded: "badge-grey" };
const LABEL = { success: "Paid", pending: "Pending", failed: "Failed", refunded: "Refunded" };

const FILTERS = [
  ["attention", "Needs a look"],
  ["all", "All"],
  ["success", "Paid"],
  ["pending", "Unpaid checkouts"],
  ["failed", "Failed"],
  ["refunded", "Refunded"],
];

// Asks Paystack itself whether the payment went through, then activates the pass if it did.
async function recheckWithPaystack(formData) {
  "use server";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!me || (me.role !== "admin" && me.role !== "super_admin")) return;

  const reference = String(formData.get("reference") || "");
  if (!reference.startsWith("PM-")) return;

  const admin = createAdminClient();
  const { data: order } = await admin.from("premium_orders").select("id, status").eq("reference", reference).maybeSingle();
  if (!order || order.status === "success" || order.status === "refunded") return;

  let tx;
  try {
    tx = await verifyTransaction(reference);
  } catch (err) {
    console.error("Paystack verify failed:", err);
    return;
  }
  if (tx.status !== "success") return;

  if (order.status === "failed") {
    await admin.from("premium_orders").update({ status: "pending" }).eq("id", order.id);
  }
  await admin.rpc("complete_premium_order", {
    p_reference: reference,
    p_amount_kobo: tx.amount,
    p_currency: tx.currency,
    p_transaction_id: tx.id != null ? String(tx.id) : null,
    p_channel: tx.channel ?? null,
    p_fee_kobo: tx.fees ?? null,
  });
  await admin.from("premium_orders").update({ reviewed_at: new Date().toISOString() }).eq("id", order.id);
  revalidatePath("/admin/payments");
}

export default async function AdminPaymentsPage({ searchParams }) {
  const sp = (await searchParams) || {};
  const filter = FILTERS.some(([k]) => k === sp.filter) ? sp.filter : "attention";

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) {
    redirect("/dashboard");
  }

  const [{ data: orders }, { data: subs }, { data: oldPayments }] = await Promise.all([
    supabase
      .from("premium_orders")
      .select(
        "id, reference, status, amount_kobo, fee_kobo, note, channel, paid_at, created_at, reviewed_at, buyer:profiles(id, full_name, email), plan:premium_plans(name)"
      )
      .order("created_at", { ascending: false })
      .limit(300),
    supabase.from("premium_subscriptions").select("order_id, status, ends_at"),
    supabase.from("payments").select("*").order("created_at", { ascending: false }).limit(30),
  ]);

  const subByOrder = new Map((subs || []).map((s) => [s.order_id, s]));
  const all = orders || [];
  const now = Date.now();

  const needsAttention = (o) => !o.reviewed_at && (o.status === "failed" || Boolean(o.note));
  const staleUnpaid = (o) => o.status === "pending" && now - new Date(o.created_at).getTime() > HOUR;

  const counts = {
    attention: all.filter(needsAttention).length,
    all: all.length,
    success: all.filter((o) => o.status === "success").length,
    pending: all.filter(staleUnpaid).length,
    failed: all.filter((o) => o.status === "failed").length,
    refunded: all.filter((o) => o.status === "refunded").length,
  };

  const visible = all.filter((o) => {
    if (filter === "attention") return needsAttention(o);
    if (filter === "all") return true;
    if (filter === "pending") return staleUnpaid(o);
    return o.status === filter;
  });

  const collected = all.filter((o) => o.status === "success").reduce((s, o) => s + Number(o.amount_kobo), 0);
  const refunded = all.filter((o) => o.status === "refunded").reduce((s, o) => s + Number(o.amount_kobo), 0);
  const fees = all.filter((o) => o.status === "success").reduce((s, o) => s + Number(o.fee_kobo || 0), 0);

  return (
    <main className="app-container app-container--wide">
      <AppHeader profile={profile} />
      <p>
        <a href="/admin">← Back to admin panel</a>
      </p>
      <h1>Premium orders</h1>
      <p className="lede-sm">
        Every checkout started on the site. A payment that Paystack confirms switches the pass on by itself; this page
        is for the ones that need a person.
      </p>

      <div className="card">
        <div className="field-row">
          <span className="field-row__label">Collected (paid orders)</span>
          <span className="field-row__value">{naira(collected)}</span>
        </div>
        <div className="field-row">
          <span className="field-row__label">Refunded</span>
          <span className="field-row__value">{naira(refunded)}</span>
        </div>
        <div className="field-row">
          <span className="field-row__label">Paystack fees recorded</span>
          <span className="field-row__value">{naira(fees)}</span>
        </div>
      </div>

      <div className="action-row" style={{ flexWrap: "wrap", margin: "12px 0" }}>
        {FILTERS.map(([key, label]) => (
          <a
            key={key}
            href={`/admin/payments?filter=${key}`}
            className={`btn btn-sm ${filter === key ? "" : "btn-outline"}`}
          >
            {label} ({counts[key]})
          </a>
        ))}
      </div>

      {visible.length === 0 && (
        <p>{filter === "attention" ? "Nothing needs a look right now. 🎉" : "No orders in this view."}</p>
      )}

      {visible.map((o) => {
        const sub = subByOrder.get(o.id);
        return (
          <div key={o.id} className="card">
            <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <span>
                <strong>{o.plan?.name || "Plan"}</strong>{" "}
                <span className={`badge ${BADGE[o.status]}`}>{LABEL[o.status]}</span>
                {needsAttention(o) && (
                  <span className="badge badge-amber" style={{ marginLeft: 6 }}>
                    Needs a look
                  </span>
                )}
                <br />
                <span style={{ fontSize: 14 }}>
                  {o.buyer ? (
                    <a href={`/admin/users?id=${o.buyer.id}`}>{o.buyer.full_name || "Unnamed"}</a>
                  ) : (
                    "Unknown buyer"
                  )}
                  <span style={{ color: "var(--ink-600)" }}> · {o.buyer?.email}</span>
                </span>
              </span>
              <strong style={{ fontSize: 18 }}>{naira(o.amount_kobo)}</strong>
            </div>

            <p style={{ margin: "8px 0 0", fontSize: 13, color: "var(--ink-600)" }}>
              <code>{o.reference}</code>
              <br />
              Started {formatDateTime(o.created_at)}
              {o.paid_at ? ` · paid ${formatDateTime(o.paid_at)}` : ""}
              {o.channel ? ` · ${o.channel}` : ""}
              {sub ? ` · pass ${sub.status} until ${formatDateTime(sub.ends_at)}` : ""}
            </p>

            {o.note && (
              <p style={{ margin: "8px 0 0", fontSize: 14, color: "#8a5a00", whiteSpace: "pre-line" }}>{o.note}</p>
            )}

            <div className="action-row" style={{ marginTop: 10, alignItems: "center", flexWrap: "wrap" }}>
              {(o.status === "pending" || o.status === "failed") && (
                <form action={recheckWithPaystack}>
                  <input type="hidden" name="reference" value={o.reference} />
                  <ActionButton pendingLabel="Asking Paystack..." className="btn btn-sm">
                    Re-check with Paystack
                  </ActionButton>
                </form>
              )}
              <OrderActions orderId={o.id} status={o.status} needsReview={needsAttention(o)} />
            </div>
          </div>
        );
      })}

      {(oldPayments || []).length > 0 && (
        <details style={{ marginTop: 32 }}>
          <summary>Earlier course payments (tutor era, read only)</summary>
          {oldPayments.map((p) => (
            <div key={p.id} className="card">
              <span style={{ fontSize: 14 }}>
                <code>{p.reference}</code> · {p.status} · {formatDateTime(p.created_at)}
                {p.amount_kobo != null ? ` · ${naira(p.amount_kobo)}` : ""}
              </span>
            </div>
          ))}
        </details>
      )}
    </main>
  );
}
