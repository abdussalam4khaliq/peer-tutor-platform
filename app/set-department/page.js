import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import SetDepartmentForm from "./set-department-form";

export const metadata = { title: "Choose your department | Coursemate" };

export default async function SetDepartmentPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile) redirect("/complete-profile");

  // Already set: nothing to do here.
  if (profile.department_id) redirect("/dashboard");

  const { data: pending } = await supabase
    .from("structure_requests")
    .select("requested_school, requested_faculty, requested_department")
    .eq("requester_id", user.id)
    .eq("status", "pending")
    .limit(1)
    .maybeSingle();

  return (
    <main className="app-container app-container--narrow">
      <AppHeader profile={profile} />
      <h1>Choose your department</h1>
      {pending ? (
        <div className="card">
          <p style={{ margin: 0 }}>
            You already asked us to add <strong>{pending.requested_school}</strong> ({pending.requested_faculty} —{" "}
            {pending.requested_department}). We&apos;ll set it up soon and you&apos;ll get a notification. You don&apos;t need to
            do anything else.
          </p>
        </div>
      ) : (
        <>
          <p className="lede-sm">
            Your department decides which school notes, courses and classmates you see. Pick yours from the list, or ask us
            to add it if it isn&apos;t there.
          </p>
          <SetDepartmentForm />
        </>
      )}
    </main>
  );
}
