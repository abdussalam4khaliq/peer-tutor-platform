import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import PageShell from "@/components/page-shell";
import ActionButton from "@/components/action-button";

export const metadata = { title: "Shared courses | Coursemate" };

// the database function checks that the caller is an admin
async function link(formData) {
  "use server";
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_link_course", { p_course: formData.get("id"), p_title: formData.get("shared") });
  if (error) console.error("admin_link_course", error.message);
  revalidatePath("/admin/shared-courses");
}

export default async function SharedCoursesPage() {
  const supabase = await createClient();
  const { data: courses, error } = await supabase.rpc("admin_course_links");
  if (error) redirect("/dashboard");
  return (
    <PageShell>
      <h1>Shared courses</h1>
      <p className="lede-sm">Give courses that teach the same thing the same shared name. Leave it empty to keep a course private to its school.</p>
      <datalist id="shared-names">{[...new Set(courses.map((c) => c.shared).filter(Boolean))].map((n) => <option key={n} value={n} />)}</datalist>
      {courses.map((c) => (
        <form key={c.id} action={link} className="card">
          <p><strong>{c.code}: {c.title}</strong><br /><small>{c.school}</small></p>
          <input type="hidden" name="id" value={c.id} />
          <input name="shared" defaultValue={c.shared || ""} list="shared-names" placeholder="Shared name" aria-label="Shared name" />
          <ActionButton>Save</ActionButton>
        </form>
      ))}
    </PageShell>
  );
}
