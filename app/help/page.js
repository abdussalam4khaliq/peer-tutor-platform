import PageShell from "@/components/page-shell";
import { createClient } from "@/lib/supabase/server";
import { SUPPORT_MAILTO } from "@/lib/site";
import VideoList from "./video-list";

export const metadata = { title: "Help | Coursemate" };

export default async function HelpPage() {
  const supabase = await createClient();
  const { data: videos, error } = await supabase
    .from("help_videos")
    .select("id, title, youtube_id")
    .order("position")
    .order("created_at");

  return (
    <PageShell>
      <h1>Help</h1>
      <p className="lede-sm">Short videos showing how to use Coursemate.</p>
      {error ? (
        <p role="alert">We couldn&apos;t load the videos. Please refresh the page.</p>
      ) : videos.length === 0 ? (
        <p>Video guides are coming soon.</p>
      ) : (
        <VideoList videos={videos} />
      )}
      <p style={{ marginTop: 16 }}>
        Still stuck? <a href={SUPPORT_MAILTO}>Contact support</a>.
      </p>
    </PageShell>
  );
}
