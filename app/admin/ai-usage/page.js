import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import AppHeader from "@/components/app-header";

export const metadata = { title: "AI usage | Coursemate" };

const KIND_LABEL = {
  note_compile: "Reading uploads / outlines / ordering",
  topic_match: "Merging and rebuilding topics",
  test_generate: "Generating tests",
  explain: "Explanations",
  past_question_exam: "Past-question exams",
};

const DAYS = 30;

export default async function AiUsagePage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) {
    redirect("/dashboard");
  }

  const since = new Date(Date.now() - DAYS * 24 * 60 * 60 * 1000).toISOString();
  const admin = createAdminClient();
  const { data: rows } = await admin
    .from("ai_usage")
    .select("profile_id, kind, model, input_tokens, output_tokens, cost_usd, source_id, created_at")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(10000);

  const usage = rows || [];
  const { data: settings } = await supabase.from("site_settings").select("usd_to_ngn").single();
  const rate = Number(settings?.usd_to_ngn || 1500);

  const sum = (list) =>
    list.reduce(
      (t, r) => ({
        calls: t.calls + 1,
        input: t.input + (r.input_tokens || 0),
        output: t.output + (r.output_tokens || 0),
        cost: t.cost + Number(r.cost_usd || 0),
      }),
      { calls: 0, input: 0, output: 0, cost: 0 }
    );

  const total = sum(usage);
  const uploadsRead = new Set(usage.filter((r) => r.kind === "note_compile" && r.source_id).map((r) => r.source_id)).size;

  const byKind = new Map();
  for (const r of usage) {
    if (!byKind.has(r.kind)) byKind.set(r.kind, []);
    byKind.get(r.kind).push(r);
  }

  const byUser = new Map();
  for (const r of usage) {
    if (!r.profile_id) continue;
    if (!byUser.has(r.profile_id)) byUser.set(r.profile_id, []);
    byUser.get(r.profile_id).push(r);
  }
  const topUsers = [...byUser.entries()]
    .map(([id, list]) => ({ id, ...sum(list) }))
    .sort((a, b) => b.input + b.output - (a.input + a.output))
    .slice(0, 10);

  const { data: people } = topUsers.length
    ? await admin.from("profiles").select("id, full_name, email").in("id", topUsers.map((u) => u.id))
    : { data: [] };
  const nameOf = (id) => {
    const p = (people || []).find((x) => x.id === id);
    return p ? `${p.full_name || "Unnamed"} (${p.email || "no email"})` : "Unknown user";
  };

  const fmt = (n) => Number(n).toLocaleString("en-NG");
  const money = (n) => `$${Number(n).toFixed(4)}`;
  const noPrices = total.cost === 0 && total.calls > 0;

  return (
    <main className="app-container app-container--wide">
      <AppHeader profile={profile} />
      <p>
        <a href="/admin">← Back to admin panel</a>
      </p>
      <h1>AI usage</h1>
      <p className="lede-sm">Last {DAYS} days of calls made by the school notes pipeline.</p>

      {noPrices && (
        <div className="card">
          <p style={{ margin: 0, fontSize: 14 }}>
            Cost shows as $0 because no prices are set. In Supabase (Edge Functions → Secrets) add{" "}
            <code>READ_PRICE_IN</code>, <code>READ_PRICE_OUT</code>, <code>MERGE_PRICE_IN</code> and{" "}
            <code>MERGE_PRICE_OUT</code> with the price in US dollars per million tokens from your Anthropic Console
            pricing page. Token counts below are always accurate.
          </p>
        </div>
      )}

      <div className="card">
        <p style={{ margin: "0 0 4px" }}>
          <strong>{fmt(total.calls)}</strong> calls · <strong>{fmt(total.input)}</strong> input tokens ·{" "}
          <strong>{fmt(total.output)}</strong> output tokens · <strong>{money(total.cost)}</strong> (about ₦{Math.round(total.cost * rate).toLocaleString("en-NG")})
        </p>
        <p style={{ margin: 0, fontSize: 14, color: "var(--ink-600)" }}>
          {fmt(uploadsRead)} upload{uploadsRead === 1 ? "" : "s"} read
          {uploadsRead > 0 && total.cost > 0 ? ` · about ${money(total.cost / uploadsRead)} per upload including merging` : ""}
        </p>
      </div>

      <h2>By kind of work</h2>
      {[...byKind.entries()].map(([kind, list]) => {
        const t = sum(list);
        return (
          <div key={kind} className="card">
            <p style={{ margin: "0 0 2px" }}>
              <strong>{KIND_LABEL[kind] || kind}</strong>
            </p>
            <p style={{ margin: 0, fontSize: 14, color: "var(--ink-600)" }}>
              {fmt(t.calls)} calls · {fmt(t.input)} in · {fmt(t.output)} out · {money(t.cost)}
            </p>
          </div>
        );
      })}
      {usage.length === 0 && <p>No AI calls recorded yet.</p>}

      <h2>Heaviest users</h2>
      {topUsers.length === 0 && <p>Nothing to show yet.</p>}
      {topUsers.map((u) => (
        <div key={u.id} className="card">
          <p style={{ margin: "0 0 2px" }}>
            <strong>{nameOf(u.id)}</strong>
          </p>
          <p style={{ margin: 0, fontSize: 14, color: "var(--ink-600)" }}>
            {fmt(u.calls)} calls · {fmt(u.input)} in · {fmt(u.output)} out · {money(u.cost)}
          </p>
        </div>
      ))}
    </main>
  );
}
