import WrongLinkButton from "@/components/wrong-link-button";
import { createClient } from "@/lib/supabase/server";
import { sanitizeHtml } from "@/lib/sanitize";

export default async function UniversalNotePage({ params }) {
  const { courseId } = await params;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("universal_notes", { p_course: courseId });
  return (
    <>
      <p><a href={`/notes/${courseId}`}>← Back to your school&apos;s notes</a></p>
      <h1>Universal note</h1>
      <p className="lede-sm">Combined from notes at several schools, for extra depth. Your exams follow your own lecturer, so start with your school&apos;s notes.</p>
      {error && <p role="alert">{error.message}</p>}
      {data && !data.allowed && <p><a className="btn" href={`/premium?course=${courseId}`}>Get Premium to read it</a></p>}
      {data?.allowed && data.topics.length === 0 && <p>Not ready yet. It appears once two schools have notes for this course, and updates on Mondays.</p>}
      {data?.topics.map((t) => (
        <details key={t.id} className="card">
          <summary><strong>{t.title}</strong></summary>
          <div className="prose" dangerouslySetInnerHTML={{ __html: sanitizeHtml(t.body) }} />
        </details>
      ))}
      {data?.allowed && data.topics.length > 0 && <WrongLinkButton courseId={courseId} />}
    </>
  );
}
