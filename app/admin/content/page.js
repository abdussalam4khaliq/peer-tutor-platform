import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import ContentManager from "./content-manager";

export const dynamic = "force-dynamic";
export const metadata = { title: "Schools & courses | Coursemate" };

export default async function AdminContentPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) {
    redirect("/dashboard");
  }

  const [{ data: schools }, { data: courses }] = await Promise.all([
    supabase.from("schools").select("id, name, faculties(id, name, departments(id, name))").order("name"),
    supabase
      .from("school_courses")
      .select("id, school_id, code, title, school_topics(count)")
      .order("code", { ascending: true }),
  ]);

  const byName = (a, b) => a.name.localeCompare(b.name);
  const sorted = (schools || []).map((s) => ({
    ...s,
    faculties: (s.faculties || [])
      .map((f) => ({ ...f, departments: (f.departments || []).slice().sort(byName) }))
      .sort(byName),
  }));

  const courseList = (courses || []).map((c) => ({
    id: c.id,
    school_id: c.school_id,
    code: c.code,
    title: c.title,
    topics: c.school_topics?.[0]?.count ?? 0,
  }));

  return (
    <main className="app-container app-container--wide">
      <AppHeader profile={profile} />
      <p>
        <a href="/admin">← Back to admin panel</a>
      </p>
      <h1>Schools & courses</h1>
      <p className="lede-sm">
        Schools, faculties and departments are how students sign up. School courses are what they study: students add
        them themselves, and you can fix a typo, add one for them, or remove one here.
      </p>
      <ContentManager schools={sorted} courses={courseList} />
    </main>
  );
}
