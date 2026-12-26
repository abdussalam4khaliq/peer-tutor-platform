import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import PageShell from "@/components/page-shell";
import ActionButton from "@/components/action-button";

export const metadata = { title: "Reward tasks | Coursemate" };
const GOALS = [["tests", "Topic tests"], ["cards", "Flashcards"], ["plans", "Study plans"], ["uploads", "Note uploads"], ["invites", "Friends invited"]];

// row level security lets only admins write to reward_tasks
async function create(formData) {
  "use server";
  const supabase = await createClient();
  const newcomer = formData.get("newcomer") === "on";
  const ends = formData.get("ends");
  const row = { title: formData.get("title"), newcomer, ends_at: newcomer || !ends ? null : `${ends}T23:59:59+01:00`, reward_days: Number(formData.get("reward")) };
  for (const [key] of GOALS) row[key] = Number(formData.get(key)) || 0;
  const { error } = await supabase.from("reward_tasks").insert(row);
  if (error) redirect(`/admin/tasks?error=${encodeURIComponent(error.message)}`);
  revalidatePath("/admin/tasks");
  redirect("/admin/tasks");
}

async function toggle(formData) {
  "use server";
  const supabase = await createClient();
  await supabase.from("reward_tasks").update({ active: formData.get("active") === "true" }).eq("id", formData.get("id"));
  revalidatePath("/admin/tasks");
}

export default async function TasksPage({ searchParams }) {
  const { error } = await searchParams;
  const supabase = await createClient();
  const { data: role } = await supabase.rpc("current_user_role");
  if (!["admin", "super_admin"].includes(role)) redirect("/dashboard");
  const { data: tasks } = await supabase.from("reward_tasks").select("*").order("created_at", { ascending: false });

  return (
    <PageShell>
      <h1>Reward tasks</h1>
      {error && <p role="alert">{error}</p>}
      <form action={create} className="card">
        <label>Title <input name="title" required maxLength={80} /></label>
        <label>Reward (premium days, 1 to 30) <input name="reward" type="number" min={1} max={30} required /></label>
        {GOALS.map(([key, label]) => <label key={key}>{label} <input name={key} type="number" min={0} defaultValue={0} /></label>)}
        <label>Ends on <input name="ends" type="date" /></label>
        <label><input name="newcomer" type="checkbox" style={{ width: "auto" }} /> For new students only (7 days from signup, no end date)</label>
        <ActionButton>Create task</ActionButton>
      </form>
      {(tasks || []).map((t) => (
        <form key={t.id} action={toggle} className="card action-row">
          <span>{t.title} · {t.reward_days} days · {t.active ? "on" : "off"}</span>
          <input type="hidden" name="id" value={t.id} />
          <input type="hidden" name="active" value={String(!t.active)} />
          <ActionButton>{t.active ? "Switch off" : "Switch on"}</ActionButton>
        </form>
      ))}
    </PageShell>
  );
}
