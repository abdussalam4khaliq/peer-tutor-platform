import PageShell from "@/components/page-shell";
import PageGuide from "@/components/page-guide";
import { createClient } from "@/lib/supabase/server";
import Calendar from "./calendar";

export const metadata = { title: "School calendar | Coursemate" };

export default async function CalendarPage() {
  const supabase = await createClient();
  const { data: role } = await supabase.rpc("current_user_role");
  const admin = ["admin", "super_admin"].includes(role);
  const { data: schoolId } = await supabase.rpc("my_school_id");
  const { data: schools } = admin ? await supabase.from("schools").select("id, name").order("name") : { data: null };

  return (
    <PageShell>
      <h1>School calendar</h1>
      <p className="lede-sm">Dates added by students of your school. Always check important dates with your school.</p>
      <PageGuide page="calendar" />
      {admin || schoolId ? (
        <Calendar admin={admin} schoolId={schoolId} schools={schools || []} />
      ) : (
        <p><a href="/set-department">Choose your department</a> to see your school&apos;s calendar.</p>
      )}
    </PageShell>
  );
}
