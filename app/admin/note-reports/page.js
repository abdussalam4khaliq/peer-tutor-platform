import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import AppHeader from "@/components/app-header";
import ActionButton from "@/components/action-button";
import { sanitizeHtml } from "@/lib/sanitize";
import { formatDate, formatDateTime } from "@/lib/format";

export const metadata = { title: "School notes moderation | Coursemate" };

const PATH = "/admin/note-reports";

// ---- server actions (every database function re-checks that the caller is an admin) ----

async function setContributionHidden(formData) {
  "use server";
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_contribution_hidden", {
    p_contribution: formData.get("contributionId"),
    p_hidden: formData.get("hidden") === "true",
  });
  if (error) console.error("admin_set_contribution_hidden", error.message);
  revalidatePath(PATH);
}

async function setTopicHidden(formData) {
  "use server";
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_topic_hidden", {
    p_topic: formData.get("topicId"),
    p_hidden: formData.get("hidden") === "true",
  });
  if (error) console.error("admin_set_topic_hidden", error.message);
  revalidatePath(PATH);
}

async function queueRebuild(formData) {
  "use server";
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_queue_topic_rebuild", { p_topic: formData.get("topicId") });
  if (error) console.error("admin_queue_topic_rebuild", error.message);
  revalidatePath(PATH);
}

async function resolveReports(formData) {
  "use server";
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_resolve_topic_reports", {
    p_topic: formData.get("topicId"),
    p_status: formData.get("status"),
    p_note: null,
  });
  if (error) console.error("admin_resolve_topic_reports", error.message);
  revalidatePath(PATH);
}

async function mergeTopics(formData) {
  "use server";
  const intoId = formData.get("intoId");
  if (!intoId) return;
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_merge_topics", {
    p_from: formData.get("fromId"),
    p_into: intoId,
  });
  if (error) console.error("admin_merge_topics", error.message);
  revalidatePath(PATH);
}

async function setVideoHidden(formData) {
  "use server";
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_video_hidden", {
    p_video: formData.get("videoId"),
    p_hidden: formData.get("hidden") === "true",
  });
  if (error) console.error("admin_set_video_hidden", error.message);
  revalidatePath(PATH);
}

async function deleteVideo(formData) {
  "use server";
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_my_video", { p_video: formData.get("videoId") });
  if (error) console.error("delete_my_video", error.message);
  revalidatePath(PATH);
}

async function queueBackfill() {
  "use server";
  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_queue_outline_backfill");
  if (error) console.error("admin_queue_outline_backfill", error.message);
  revalidatePath(PATH);
}

export default async function NoteReportsPage() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile || (profile.role !== "admin" && profile.role !== "super_admin")) {
    redirect("/dashboard");
  }

  // The admin check above is the gate; reading across schools needs the server key.
  const admin = createAdminClient();

  const [{ data: reports }, { data: jobs }, { data: lowRated }, { data: allTopics }] = await Promise.all([
    admin
      .from("content_reports")
      .select("id, reporter_id, target_id, reason, created_at")
      .eq("target_type", "school_topic")
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(200),
    admin
      .from("note_jobs")
      .select("id, kind, status, attempts, error, created_at")
      .in("status", ["pending", "processing", "failed"])
      .order("created_at", { ascending: false })
      .limit(20),
    supabase.rpc("admin_low_rated_school_topics"),
    admin.from("school_topics").select("id, learning_objectives").eq("hidden", false),
  ]);

  // videos students added that were reported or hidden
  const { data: flaggedVideos } = await admin
    .from("school_topic_videos")
    .select("id, title, youtube_id, hidden, report_count, added_by, topic:school_topics(title, course:school_courses(code))")
    .or("hidden.eq.true,report_count.gt.0")
    .order("created_at", { ascending: false })
    .limit(50);

  const missingOutlines = (allTopics || []).filter(
    (t) => !Array.isArray(t.learning_objectives) || t.learning_objectives.length === 0
  ).length;

  // group open reports by the topic they are about
  const reportsByTopic = new Map();
  for (const r of reports || []) {
    if (!reportsByTopic.has(r.target_id)) reportsByTopic.set(r.target_id, []);
    reportsByTopic.get(r.target_id).push(r);
  }
  const topicIds = [...reportsByTopic.keys()];

  const [{ data: topics }, { data: contributions }] = topicIds.length
    ? await Promise.all([
        admin
          .from("school_topics")
          .select("id, title, body, hidden, contribution_count, school_course_id, school_courses(code, title, schools(name))")
          .in("id", topicIds),
        admin
          .from("note_contributions")
          .select("id, school_topic_id, contributor_id, content, hidden, created_at")
          .in("school_topic_id", topicIds)
          .order("created_at", { ascending: true }),
      ])
    : [{ data: [] }, { data: [] }];

  const topicById = new Map((topics || []).map((t) => [t.id, t]));
  const courseIds = [...new Set((topics || []).map((t) => t.school_course_id))];

  const { data: siblingTopics } = courseIds.length
    ? await admin.from("school_topics").select("id, title, school_course_id").in("school_course_id", courseIds)
    : { data: [] };

  const peopleIds = [
    ...new Set([...(reports || []).map((r) => r.reporter_id), ...(contributions || []).map((c) => c.contributor_id)]),
  ];
  const { data: people } = peopleIds.length
    ? await admin.from("profiles").select("id, full_name, email").in("id", peopleIds)
    : { data: [] };
  const person = (id) => {
    const p = (people || []).find((x) => x.id === id);
    return p ? `${p.full_name || "Unnamed"} (${p.email || "no email"})` : "Unknown user";
  };

  return (
    <main className="app-container app-container--wide">
      <AppHeader profile={profile} />
      <p>
        <a href="/admin">← Back to admin panel</a>
      </p>
      <h1>School notes moderation</h1>
      <p className="lede-sm">
        Students report topics they think are wrong or inappropriate. Hiding a contribution takes it out of the topic,
        and the topic is rebuilt automatically within a couple of minutes.
      </p>

      <h2>Open reports</h2>
      {topicIds.length === 0 && <p>No open reports right now.</p>}

      {topicIds.map((topicId) => {
        const topicReports = reportsByTopic.get(topicId);
        const topic = topicById.get(topicId);

        if (!topic) {
          return (
            <div key={topicId} className="card">
              <p style={{ margin: "0 0 8px" }}>
                <strong>A reported topic no longer exists</strong>{" "}
                <span className="badge badge-amber">
                  {topicReports.length} report{topicReports.length === 1 ? "" : "s"}
                </span>
              </p>
              <form action={resolveReports}>
                <input type="hidden" name="topicId" value={topicId} />
                <input type="hidden" name="status" value="dismissed" />
                <ActionButton pendingLabel="Closing..." className="btn btn-sm btn-outline">
                  Close these reports
                </ActionButton>
              </form>
            </div>
          );
        }

        const topicContributions = (contributions || []).filter((c) => c.school_topic_id === topic.id);
        const mergeTargets = (siblingTopics || []).filter(
          (t) => t.school_course_id === topic.school_course_id && t.id !== topic.id
        );
        const course = topic.school_courses;

        return (
          <div key={topic.id} className="card">
            <p style={{ margin: "0 0 4px" }}>
              <strong>{topic.title}</strong>{" "}
              <span className="badge badge-amber">
                {topicReports.length} report{topicReports.length === 1 ? "" : "s"}
              </span>
              {topic.hidden && (
                <span className="badge badge-grey" style={{ marginLeft: 6 }}>
                  Hidden from students
                </span>
              )}
            </p>
            <p style={{ margin: "0 0 10px", fontSize: 14, color: "var(--ink-600)" }}>
              {course?.schools?.name} · {course?.code} — {course?.title} · built from {topic.contribution_count} upload
              {topic.contribution_count === 1 ? "" : "s"}
            </p>

            <h4 style={{ margin: "8px 0 4px" }}>What students said</h4>
            <ul style={{ margin: "0 0 10px", paddingLeft: 20, fontSize: 14 }}>
              {topicReports.map((r) => (
                <li key={r.id}>
                  {r.reason} <span style={{ color: "var(--ink-600)" }}>— {person(r.reporter_id)}, {formatDateTime(r.created_at)}</span>
                </li>
              ))}
            </ul>

            <details style={{ marginBottom: 10 }}>
              <summary>Read the current note</summary>
              <div className="prose" dangerouslySetInnerHTML={{ __html: sanitizeHtml(topic.body) }} />
            </details>

            <h4 style={{ margin: "8px 0 4px" }}>Contributions in this topic</h4>
            {topicContributions.length === 0 && <p style={{ fontSize: 14 }}>No contributions are stored for this topic.</p>}
            {topicContributions.map((c) => (
              <div key={c.id} style={{ borderTop: "1px solid var(--line, #e5e5e5)", padding: "8px 0" }}>
                <p style={{ margin: "0 0 4px", fontSize: 14 }}>
                  {person(c.contributor_id)} · {formatDate(c.created_at)}{" "}
                  {c.hidden && <span className="badge badge-grey">Hidden</span>}
                </p>
                <details>
                  <summary>Show what they uploaded</summary>
                  <div className="prose" dangerouslySetInnerHTML={{ __html: sanitizeHtml(c.content) }} />
                </details>
                <form action={setContributionHidden} style={{ marginTop: 6 }}>
                  <input type="hidden" name="contributionId" value={c.id} />
                  <input type="hidden" name="hidden" value={c.hidden ? "false" : "true"} />
                  <ActionButton pendingLabel="Saving..." className="btn btn-sm btn-outline">
                    {c.hidden ? "Show again and rebuild" : "Hide and rebuild topic"}
                  </ActionButton>
                </form>
              </div>
            ))}

            <div className="action-row" style={{ marginTop: 12, alignItems: "center", flexWrap: "wrap" }}>
              <form action={queueRebuild}>
                <input type="hidden" name="topicId" value={topic.id} />
                <ActionButton pendingLabel="Queuing..." className="btn btn-sm btn-outline">
                  Rebuild topic
                </ActionButton>
              </form>

              <form action={setTopicHidden}>
                <input type="hidden" name="topicId" value={topic.id} />
                <input type="hidden" name="hidden" value={topic.hidden ? "false" : "true"} />
                <ActionButton pendingLabel="Saving..." className="btn btn-sm btn-danger">
                  {topic.hidden ? "Show topic again" : "Hide whole topic"}
                </ActionButton>
              </form>

              {mergeTargets.length > 0 && (
                <form action={mergeTopics} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input type="hidden" name="fromId" value={topic.id} />
                  <select name="intoId" defaultValue="" aria-label="Merge into another topic">
                    <option value="" disabled>
                      Merge into...
                    </option>
                    {mergeTargets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                  <ActionButton pendingLabel="Merging..." className="btn btn-sm btn-outline">
                    Merge
                  </ActionButton>
                </form>
              )}
            </div>

            <div className="action-row" style={{ marginTop: 10 }}>
              <form action={resolveReports}>
                <input type="hidden" name="topicId" value={topic.id} />
                <input type="hidden" name="status" value="resolved" />
                <ActionButton pendingLabel="Saving..." className="btn btn-sm">
                  Mark reports resolved
                </ActionButton>
              </form>
              <form action={resolveReports}>
                <input type="hidden" name="topicId" value={topic.id} />
                <input type="hidden" name="status" value="dismissed" />
                <ActionButton pendingLabel="Saving..." className="btn btn-sm btn-outline">
                  Dismiss (nothing wrong)
                </ActionButton>
              </form>
              <a className="btn btn-outline btn-sm" href={`/notes/${topic.school_course_id}?topic=${topic.id}`}>
                Open in reader →
              </a>
            </div>
          </div>
        );
      })}

      <h2>Low-rated topics</h2>
      <p className="lede-sm">Topics rated below 2.5★ by at least 5 students.</p>
      {(!lowRated || lowRated.length === 0) && <p>Nothing rated that low right now.</p>}
      {(lowRated || []).map((t) => (
        <div key={t.topic_id} className="card">
          <p style={{ margin: "0 0 8px" }}>
            <strong>{t.title}</strong> <span className="badge badge-amber">{t.avg_rating}★ ({t.rating_count} ratings)</span>
            {t.hidden && (
              <span className="badge badge-grey" style={{ marginLeft: 6 }}>
                Hidden from students
              </span>
            )}
          </p>
          <p style={{ margin: "0 0 10px", fontSize: 14, color: "var(--ink-600)" }}>{t.course_code}</p>
          <div className="action-row">
            <a className="btn btn-outline btn-sm" href={`/notes/${t.school_course_id}?topic=${t.topic_id}`}>
              Open in reader →
            </a>
            <form action={setTopicHidden}>
              <input type="hidden" name="topicId" value={t.topic_id} />
              <input type="hidden" name="hidden" value={t.hidden ? "false" : "true"} />
              <ActionButton pendingLabel="Saving..." className="btn btn-sm btn-danger">
                {t.hidden ? "Show topic again" : "Hide whole topic"}
              </ActionButton>
            </form>
          </div>
        </div>
      ))}

      <h2>Reported videos</h2>
      <p className="lede-sm">
        Videos students added under topics. A video is hidden automatically once enough different students report it.
      </p>
      {(!flaggedVideos || flaggedVideos.length === 0) && <p>No reported or hidden videos.</p>}
      {(flaggedVideos || []).map((v) => (
        <div key={v.id} className="card">
          <p style={{ margin: "0 0 4px" }}>
            <strong>{v.title}</strong>{" "}
            {v.hidden ? <span className="badge badge-grey">Hidden</span> : null}{" "}
            <span className="badge badge-amber">
              {v.report_count} report{v.report_count === 1 ? "" : "s"}
            </span>
          </p>
          <p style={{ margin: "0 0 8px", fontSize: 14, color: "var(--ink-600)" }}>
            {v.topic?.course?.code} · {v.topic?.title} ·{" "}
            <a href={`https://www.youtube.com/watch?v=${v.youtube_id}`} target="_blank" rel="noopener noreferrer">
              Open on YouTube ↗
            </a>
          </p>
          <div className="action-row">
            <form action={setVideoHidden}>
              <input type="hidden" name="videoId" value={v.id} />
              <input type="hidden" name="hidden" value={v.hidden ? "false" : "true"} />
              <ActionButton pendingLabel="Saving..." className="btn btn-sm btn-outline">
                {v.hidden ? "Show again (clears reports)" : "Hide"}
              </ActionButton>
            </form>
            <form action={deleteVideo}>
              <input type="hidden" name="videoId" value={v.id} />
              <ActionButton pendingLabel="Deleting..." className="btn btn-sm btn-danger">
                Delete
              </ActionButton>
            </form>
          </div>
        </div>
      ))}

      <h2 id="jobs">Background jobs</h2>
      <p className="lede-sm">
        Rebuilds, reordering and outline fixes run in the background every minute. Failed jobs stay here so you can see
        why.
      </p>

      {missingOutlines > 0 && (
        <div className="card">
          <p style={{ margin: "0 0 8px" }}>
            {missingOutlines} topic{missingOutlines === 1 ? " has" : "s have"} no learning objectives or topic list yet.
          </p>
          <form action={queueBackfill}>
            <ActionButton pendingLabel="Queuing..." className="btn btn-sm">
              Generate the missing outlines
            </ActionButton>
          </form>
        </div>
      )}

      {(!jobs || jobs.length === 0) && <p>No jobs waiting or failed.</p>}
      {(jobs || []).map((j) => (
        <div key={j.id} className="card">
          <p style={{ margin: 0 }}>
            {j.kind.replace("_", " ")}{" "}
            <span className={`badge ${j.status === "failed" ? "badge-grey" : "badge-amber"}`}>{j.status}</span>{" "}
            <span style={{ fontSize: 13, color: "var(--ink-600)" }}>
              attempt {j.attempts} · {formatDateTime(j.created_at)}
            </span>
          </p>
          {j.error && <p style={{ fontSize: 14, color: "red", margin: "4px 0 0" }}>{j.error}</p>}
        </div>
      ))}
    </main>
  );
}
