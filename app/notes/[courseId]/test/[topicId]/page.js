import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import TestRunner from "./test-runner";

export const metadata = { title: "Topic test | Coursemate" };

export default async function SchoolTestPage({ params }) {
  const { courseId, topicId } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile) redirect("/complete-profile");

  // Row level security only returns topics from the student's own school.
  const { data: topic } = await supabase
    .from("school_topics")
    .select("id, title, school_course_id")
    .eq("id", topicId)
    .eq("school_course_id", courseId)
    .maybeSingle();
  if (!topic) notFound();

  const now = new Date();
  const isPremium =
    Boolean(profile.premium_until && new Date(profile.premium_until) > now) ||
    Boolean(profile.paid_until && new Date(profile.paid_until) > now) ||
    profile.role === "admin" ||
    profile.role === "super_admin";

  const { data: lastAttempt } = await supabase
    .from("school_test_attempts")
    .select("id, score_percent, passed, correct_count, total, earned_exp, results, ai_review, submitted_at")
    .eq("profile_id", user.id)
    .eq("school_topic_id", topic.id)
    .eq("status", "submitted")
    .order("submitted_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  return (
    <main className="app-container app-container--narrow">
      <AppHeader profile={profile} />
      <p>
        <a href={`/notes/${courseId}?topic=${topic.id}`}>← Back to the notes</a>
      </p>
      <h1>Test: {topic.title}</h1>
      <TestRunner topicId={topic.id} courseId={courseId} isPremium={isPremium} lastAttempt={lastAttempt || null} />
    </main>
  );
}
