import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import { formatDate } from "@/lib/format";
import JoinButton from "./join-button";

export const metadata = { title: "Join a group pass | Coursemate" };

export default async function JoinGroupPage({ params }) {
  const { code } = await params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/premium/join/${code}`)}`);

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile) redirect("/complete-profile");

  const { data: invite } = await supabase.rpc("preview_premium_invite", { p_code: code });

  return (
    <main className="app-container app-container--narrow">
      <AppHeader profile={profile} />
      <h1>Group pass</h1>

      {!invite?.valid && (
        <div className="card">
          <p style={{ margin: 0 }}>This invite link isn&apos;t valid any more. Ask your friend for a new one.</p>
        </div>
      )}

      {invite?.valid && invite.is_owner && (
        <div className="card">
          <p style={{ margin: 0 }}>This is your own group pass. Send this link to your friends instead.</p>
        </div>
      )}

      {invite?.valid && !invite.is_owner && invite.already_member && (
        <div className="card">
          <p style={{ margin: "0 0 8px" }}>You&apos;ve already joined this group pass.</p>
          <a href="/premium">See my premium →</a>
        </div>
      )}

      {invite?.valid && !invite.is_owner && !invite.already_member && (
        <div className="card">
          <p style={{ marginTop: 0 }}>
            <strong>{invite.owner_name}</strong> invited you to their <strong>{invite.plan_name}</strong>.
          </p>
          <p style={{ margin: "0 0 4px", fontSize: 14 }}>Premium on:</p>
          <ul style={{ margin: "0 0 10px", paddingLeft: 20 }}>
            {invite.courses.map((c) => (
              <li key={c.id}>
                {c.code} — {c.title}
              </li>
            ))}
          </ul>
          <p style={{ fontSize: 14, color: "var(--ink-600)" }}>
            Valid until {formatDate(invite.ends_at)} · {invite.seats_left} seat{invite.seats_left === 1 ? "" : "s"} left.
            You must be a student at the same school.
          </p>
          {invite.seats_left > 0 ? (
            <JoinButton code={code} />
          ) : (
            <p style={{ color: "red" }}>This group pass is full.</p>
          )}
        </div>
      )}
    </main>
  );
}
