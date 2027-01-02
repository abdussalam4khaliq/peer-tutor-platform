import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { extractYouTubeId } from "@/lib/youtube";
import PageShell from "@/components/page-shell";
import ActionButton from "@/components/action-button";
import { GUIDE_PAGES } from "@/lib/guide-pages";

export const metadata = { title: "Video guides | Coursemate" };

function PageSelect({ value }) {
  return (
    <label>Also show on
      <select name="page" defaultValue={value || ""}>
        <option value="">Help page only</option>
        {GUIDE_PAGES.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select>
    </label>
  );
}

// row level security lets only admins write to help_videos
function done(error) {
  if (error) redirect(`/admin/videos?error=${encodeURIComponent(error)}`);
  revalidatePath("/admin/videos");
  revalidatePath("/help");
  redirect("/admin/videos");
}

async function add(formData) {
  "use server";
  const youtube_id = extractYouTubeId(String(formData.get("url")).trim());
  if (!youtube_id) done("That is not a YouTube video link.");
  const supabase = await createClient();
  const { error } = await supabase.from("help_videos").insert({
    title: String(formData.get("title")).trim(),
    youtube_id,
    page: formData.get("page") || null,
    position: Number(formData.get("position")) || 0,
  });
  done(error?.message);
}

async function save(formData) {
  "use server";
  const supabase = await createClient();
  const { error } = await supabase
    .from("help_videos")
    .update({ title: String(formData.get("title")).trim(), position: Number(formData.get("position")) || 0, page: formData.get("page") || null })
    .eq("id", formData.get("id"));
  done(error?.message);
}

async function remove(formData) {
  "use server";
  const supabase = await createClient();
  const { error } = await supabase.from("help_videos").delete().eq("id", formData.get("id"));
  done(error?.message);
}

export default async function VideosPage({ searchParams }) {
  const { error } = await searchParams;
  const supabase = await createClient();
  const { data: role } = await supabase.rpc("current_user_role");
  if (!["admin", "super_admin"].includes(role)) redirect("/dashboard");
  const { data: videos } = await supabase.from("help_videos").select("*").order("position").order("created_at");

  return (
    <PageShell>
      <h1>Video guides</h1>
      <p className="lede-sm">All videos appear on the Help page. Lower order numbers show first.</p>
      {error && <p role="alert">{error}</p>}
      <form action={add} className="card">
        <label>YouTube link <input name="url" required /></label>
        <label>Title <input name="title" required minLength={3} maxLength={120} /></label>
        <label>Order <input name="position" type="number" defaultValue={(videos?.length || 0) + 1} /></label>
        <PageSelect />
        <ActionButton>Add video</ActionButton>
      </form>
      {(videos || []).map((v) => (
        <div key={v.id} className="card">
          <form action={save}>
            <input type="hidden" name="id" value={v.id} />
            <label>Title <input name="title" required minLength={3} maxLength={120} defaultValue={v.title} /></label>
            <label>Order <input name="position" type="number" defaultValue={v.position} /></label>
            <PageSelect value={v.page} />
            <ActionButton>Save</ActionButton>
          </form>
          <form action={remove} className="action-row">
            <input type="hidden" name="id" value={v.id} />
            <a href={`https://youtu.be/${v.youtube_id}`} target="_blank" rel="noreferrer">Open on YouTube</a>
            <ActionButton>Remove</ActionButton>
          </form>
        </div>
      ))}
    </PageShell>
  );
}
