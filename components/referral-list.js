import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/format";

export default async function ReferralList({ profileId = null }) {
  const supabase = await createClient();
  const { data } = await supabase.rpc("referral_list", { p_profile: profileId });
  if (!data) return null;
  return (
    <div className="card">
      <h3>{profileId ? "Referrals" : "People you invited"} ({data.people.length})</h3>
      {data.referred_by && <p>Referred by {data.referred_by}</p>}
      {data.people.length === 0 && <p>No one yet.</p>}
      {data.people.map((p, i) => (
        <div key={i} className="field-row">
          <span className="field-row__label">{p.name} · joined {formatDate(p.joined)}</span>
          <span className="field-row__value">{p.paid ? "Paid" : "Free"}{p.days > 0 && ` · +${p.days} days`}</span>
        </div>
      ))}
    </div>
  );
}
