import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import AppHeader from "@/components/app-header";
import { formatDate } from "@/lib/format";
import PlanPicker from "./plan-picker";
import ReferralShare from "@/components/referral-share";
import { OwnedPassControls, LeaveGroupButton } from "./manage-pass";
import PageGuide from "@/components/page-guide";

export const metadata = { title: "Premium | Coursemate" };

export default async function PremiumPage({ searchParams }) {
  const query = (await searchParams) || {};
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profile) redirect("/complete-profile");

  const { data: schoolId } = await supabase.rpc("current_user_school_id");

  const [{ data: plans }, { data: courses }, { data: overview }, { data: referral }] = await Promise.all([
    supabase.from("premium_plans").select("*").eq("active", true).order("sort_order", { ascending: true }),
    schoolId
      ? supabase.from("school_courses").select("id, code, title").eq("school_id", schoolId).order("code")
      : Promise.resolve({ data: [] }),
    supabase.rpc("my_premium_overview"),
    supabase.rpc("my_referral_summary"),
  ]);

  const owned = overview?.owned || [];
  const memberships = overview?.memberships || [];
  const earnedUntil = overview?.earned_until || null;
  const allCourses = courses || [];

  return (
    <main className="app-container app-container--narrow">
      <AppHeader profile={profile} />
      <h1>Premium</h1>
      <PageGuide page="premium" />
      <p className="lede-sm">
        Premium is per course. It unlocks unlimited test retakes with fresh questions, a personal AI review of your
        mistakes, and a bigger monthly upload limit for each course you pay for.
      </p>

      <div className="card">
        <p style={{ margin: "0 0 6px", fontWeight: 600 }}>Free vs premium</p>
        <ul style={{ margin: 0, paddingLeft: 20, fontSize: 14 }}>
          <li>
            <strong>Free:</strong> read your school&apos;s notes, one attempt per topic test with corrections, a small
            monthly upload limit. A PDF counts as 3 uploads.
          </li>
          <li>
            <strong>Premium:</strong> retake tests as often as you like with new questions, a personal AI review of
            what you missed, more uploads each month, the ability to create study groups, universal course notes, and unlimited posting on all-schools forums.
          </li>
        </ul>
      </div>

      {earnedUntil && (
        <div className="card">
          <p style={{ margin: 0, fontSize: 14 }}>
            You also have <strong>earned premium days</strong> from uploading notes, valid on all your courses until{" "}
            {formatDate(earnedUntil)}.
          </p>
        </div>
      )}

      {owned.length > 0 && <h2>Your passes</h2>}
      {owned.map((s) => {
        const includedIds = new Set(s.courses.map((c) => c.id));
        const freeSlots = Math.max(s.course_slots - s.courses.length, 0);
        const available = allCourses.filter((c) => !includedIds.has(c.id));
        return (
          <div key={s.subscription_id} className="card">
            <p style={{ margin: "0 0 4px" }}>
              <strong>{s.plan_name}</strong> <span className="badge badge-green">Active</span>
            </p>
            <p style={{ margin: "0 0 8px", fontSize: 14, color: "var(--ink-600)" }}>Until {formatDate(s.ends_at)}</p>
            {s.courses.length > 0 && (
              <ul style={{ margin: "0 0 4px", paddingLeft: 20 }}>
                {s.courses.map((c) => (
                  <li key={c.id}>
                    <a href={`/notes/${c.id}`}>
                      {c.code} — {c.title}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            <OwnedPassControls
              subscriptionId={s.subscription_id}
              inviteCode={s.invite_code}
              members={{ list: s.members, seatsLeft: Math.max(s.seats - 1 - s.members.length, 0) }}
              freeSlots={freeSlots}
              availableCourses={available}
            />
          </div>
        );
      })}

      {memberships.length > 0 && <h2>Group passes you joined</h2>}
      {memberships.map((s) => (
        <div key={s.subscription_id} className="card">
          <p style={{ margin: "0 0 4px" }}>
            <strong>{s.plan_name}</strong> from {s.owner_name} <span className="badge badge-green">Active</span>
          </p>
          <p style={{ margin: "0 0 8px", fontSize: 14, color: "var(--ink-600)" }}>Until {formatDate(s.ends_at)}</p>
          <ul style={{ margin: "0 0 10px", paddingLeft: 20 }}>
            {s.courses.map((c) => (
              <li key={c.id}>
                <a href={`/notes/${c.id}`}>
                  {c.code} — {c.title}
                </a>
              </li>
            ))}
          </ul>
          <LeaveGroupButton subscriptionId={s.subscription_id} />
        </div>
      ))}

      <h2 style={{ marginTop: 32 }}>Invite friends, earn premium</h2>
      <p className="lede-sm">
        When a friend you invite buys their first pass, you earn {referral?.reward_days ?? 14} premium days, valid on
        all your courses.
        {referral?.friends_rewarded > 0
          ? ` So far ${referral.friends_rewarded} friend${referral.friends_rewarded === 1 ? "" : "s"} joined premium, and you earned ${referral.days_earned} days.`
          : ""}
      </p>
      <ReferralShare referralCode={profile.referral_code} />

      <h2 style={{ marginTop: 32 }}>{owned.length > 0 ? "Buy another pass" : "Get premium"}</h2>
      {!schoolId && (
        <p>
          Your account needs a department set before you can buy premium.{" "}
          <a href="/set-department">Choose your department</a>
        </p>
      )}
      {schoolId && (plans || []).length > 0 && (
        <PlanPicker plans={plans} courses={allCourses} initialCourseId={query.course || null} />
      )}
      {schoolId && (!plans || plans.length === 0) && <p>No plans are available right now. Please check back soon.</p>}
    </main>
  );
}
