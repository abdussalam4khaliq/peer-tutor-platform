import AppHeader from "@/components/app-header";
import { createClient } from "@/lib/supabase/server";
import { SUPPORT_MAILTO } from "@/lib/site";
import VideoList from "./video-list";

export const metadata = { title: "Help | Coursemate" };

export default async function HelpPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  const { data: profile } = user
    ? await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle()
    : { data: null };
  const { data: videos, error } = await supabase
    .from("help_videos")
    .select("id, title, youtube_id")
    .order("position")
    .order("created_at");

  return (
    <main className="app-container">
      {profile ? (
        <AppHeader profile={profile} />
      ) : (
        <p>
          <a href="/">← Coursemate</a> · <a href="/login">Log in</a> · <a href="/signup">Sign up</a>
        </p>
      )}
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
    </main>
  );
}
