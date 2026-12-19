import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import FlashcardDeck from "./flashcard-deck";

export const metadata = { title: "Flashcards | Coursemate" };

export default async function FlashcardsPage({ params }) {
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

  return (
    <main className="app-container app-container--narrow">
      <AppHeader profile={profile} />
      <p>
        <a href={`/notes/${courseId}?topic=${topic.id}`}>← Back to the notes</a>
      </p>
      <h1>Flashcards: {topic.title}</h1>
      <FlashcardDeck topicId={topic.id} courseId={courseId} />
    </main>
  );
}
