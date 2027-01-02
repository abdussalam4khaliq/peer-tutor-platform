import AppHeader from "@/components/app-header";
import { createClient } from "@/lib/supabase/server";
import PageGuide from "@/components/page-guide";
import Calculator from "./calculator";

export const metadata = { title: "CGPA calculator | Coursemate" };

export default async function CgpaPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: profile } = user
    ? await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle()
    : { data: null };
  return (
    <main className="app-container">
      {profile ? (
        <AppHeader profile={profile} />
      ) : (
        <p>
          <a href="/">← Coursemate</a> · <a href="/login">Log in</a> · <a href="/signup">Sign up</a>
        </p>
      )}
      <h1>CGPA calculator</h1>
      <p className="lede-sm">Work out your GPA and CGPA, and what you need to reach your target. For a carry-over, add the course again in the semester you retook it.</p>
      <PageGuide page="cgpa" />
      <Calculator userId={user?.id || null} />
    </main>
  );
}
