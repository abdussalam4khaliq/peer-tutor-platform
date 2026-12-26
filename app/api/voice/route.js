import { getCloudflareContext } from "@opennextjs/cloudflare";
import { createClient } from "@/lib/supabase/server";

const fail = (message, status = 400) => Response.json({ error: message }, { status });
const bucket = () => getCloudflareContext().env.VOICE;

export async function POST(request) {
  const url = new URL(request.url);
  const type = request.headers.get("content-type") || "";
  if (!type.startsWith("audio/")) return fail("Audio only");
  if (Number(request.headers.get("content-length")) > 1_000_000) return fail("Recording is too large", 413);
  const audio = await request.arrayBuffer();
  if (!audio.byteLength || audio.byteLength > 1_000_000) return fail("Recording is empty or too large", 413);

  const db = await createClient();
  const { data: id, error } = await db.rpc("voice_add", { p_group: url.searchParams.get("group"), p_topic: url.searchParams.get("topic") });
  if (error) return fail(error.message);
  await bucket().put(`voice/${id}`, audio, { httpMetadata: { contentType: type } });
  return Response.json({ id });
}

export async function GET(request) {
  const id = new URL(request.url).searchParams.get("id");
  const db = await createClient();
  const { data: allowed } = await db.rpc("voice_can_play", { p_id: id });
  if (!allowed) return fail("Not available", 404);
  const file = (await bucket().get(`voice/${id}`)) || (await bucket().get(`keep/${id}`));
  if (!file) return fail("Not available", 404);
  return new Response(file.body, {
    headers: { "content-type": file.httpMetadata?.contentType || "audio/webm", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff" },
  });
}

// report (keeps a copy that does not expire) or delete your own
export async function DELETE(request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  const report = url.searchParams.get("report") === "1";
  const db = await createClient();
  if (report) {
    const { data: allowed } = await db.rpc("voice_can_play", { p_id: id });
    const file = allowed && (await bucket().get(`voice/${id}`));
    if (file) await bucket().put(`keep/${id}`, await file.arrayBuffer(), { httpMetadata: file.httpMetadata });
  }
  const { data: done, error } = await db.rpc(report ? "voice_report" : "voice_delete", { p_id: id });
  if (error || !done) return fail("Could not do that");
  if (!report) await bucket().delete(`voice/${id}`);
  return Response.json({ ok: true });
}
