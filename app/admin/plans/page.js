import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import AppHeader from "@/components/app-header";
import ActionButton from "@/components/action-button";

export const dynamic = "force-dynamic";
export const metadata = { title: "Plans & prices | Coursemate" };

async function isAdmin() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return false;
  const { data: me } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  return Boolean(me && (me.role === "admin" || me.role === "super_admin"));
}

function readPlan(formData) {
  const int = (key, min, max) => {
    const n = Number(formData.get(key));
    return Number.isInteger(n) && n >= min && n <= max ? n : null;
  };
  const name = String(formData.get("name") || "").trim().slice(0, 80);
  const description = String(formData.get("description") || "").trim().slice(0, 300);
  const price = int("price_naira", 100, 1000000);
  const courses = int("course_count", 1, 10);
  const months = int("duration_months", 1, 12);
  const seats = int("seats", 1, 10);
  const sort = int("sort_order", 0, 1000);
  if (!name || price === null || courses === null || months === null || seats === null || sort === null) return null;
  return {
    name,
    description,
    price_naira: price,
    course_count: courses,
    duration_months: months,
    seats,
    sort_order: sort,
    active: formData.get("active") === "on",
  };
}

async function savePlan(formData) {
  "use server";
  if (!(await isAdmin())) return;
  const plan = readPlan(formData);
  const id = String(formData.get("id") || "");
  if (!plan || !id) return;
  const admin = createAdminClient();
  const { error } = await admin.from("premium_plans").update(plan).eq("id", id);
  if (error) console.error("savePlan failed:", error.message);
  revalidatePath("/admin/plans");
  revalidatePath("/premium");
}

async function addPlan(formData) {
  "use server";
  if (!(await isAdmin())) return;
  const plan = readPlan(formData);
  if (!plan) return;
  const admin = createAdminClient();
  const { error } = await admin.from("premium_plans").insert(plan);
  if (error) console.error("addPlan failed:", error.message);
  revalidatePath("/admin/plans");
  revalidatePath("/premium");
}

function PlanFields({ plan }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
      <label style={{ gridColumn: "1 / -1" }}>
        Name
        <input name="name" defaultValue={plan?.name || ""} maxLength={80} required />
      </label>
      <label style={{ gridColumn: "1 / -1" }}>
        Description students see
        <input name="description" defaultValue={plan?.description || ""} maxLength={300} />
      </label>
      <label>
        Price (₦)
        <input name="price_naira" type="number" min={100} step={50} defaultValue={plan?.price_naira ?? ""} required />
      </label>
      <label>
        Courses covered
        <input name="course_count" type="number" min={1} max={10} defaultValue={plan?.course_count ?? 1} required />
      </label>
      <label>
        Months
        <input name="duration_months" type="number" min={1} max={12} defaultValue={plan?.duration_months ?? 4} required />
      </label>
      <label>
        People (1 = just you)
        <input name="seats" type="number" min={1} max={10} defaultValue={plan?.seats ?? 1} required />
      </label>
      <label>
        Order on page
        <input name="sort_order" type="number" min={0} defaultValue={plan?.sort_order ?? 0} required />
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <input type="checkbox" name="active" defaultChecked={plan ? plan.active : true} style={{ width: "auto" }} />
        Available to buy
      </label>
    </div>
  );
}

export default async function PlansPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) {
    redirect("/dashboard");
  }

  const [{ data: plans }, { data: subs }] = await Promise.all([
    supabase.from("premium_plans").select("*").order("sort_order", { ascending: true }),
    supabase.from("premium_subscriptions").select("plan_id").eq("status", "active"),
  ]);

  const activeByPlan = new Map();
  for (const s of subs || []) activeByPlan.set(s.plan_id, (activeByPlan.get(s.plan_id) || 0) + 1);

  return (
    <main className="app-container app-container--wide">
      <AppHeader profile={profile} />
      <p>
        <a href="/admin">← Back to admin panel</a>
      </p>
      <h1>Plans & prices</h1>
      <p className="lede-sm">
        Changes apply to new purchases only. Passes people already bought keep the price they paid and their dates.
        Paystack may add a small fee on top of the price at checkout.
      </p>

      {(plans || []).map((plan) => (
        <form key={plan.id} action={savePlan} className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <input type="hidden" name="id" value={plan.id} />
          <p style={{ margin: 0 }}>
            <strong>{plan.name}</strong>{" "}
            <span className={`badge ${plan.active ? "badge-green" : "badge-grey"}`}>{plan.active ? "On sale" : "Off"}</span>{" "}
            <span style={{ fontSize: 13, color: "var(--ink-600)" }}>
              {activeByPlan.get(plan.id) || 0} active pass{(activeByPlan.get(plan.id) || 0) === 1 ? "" : "es"}
            </span>
          </p>
          <PlanFields plan={plan} />
          <ActionButton pendingLabel="Saving..." className="btn btn-sm">
            Save changes
          </ActionButton>
        </form>
      ))}

      <h2>Add a plan</h2>
      <form action={addPlan} className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <PlanFields plan={null} />
        <ActionButton pendingLabel="Adding..." className="btn btn-sm">
          Add plan
        </ActionButton>
      </form>
    </main>
  );
}
