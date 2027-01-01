import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

export const metadata = { title: "Unsubscribe | Coursemate" };

// a button, not the link itself, so email scanners that open links don't unsubscribe people
async function unsubscribe(formData) {
  "use server";
  const supabase = await createClient();
  const { data } = await supabase.rpc("unsubscribe_email", { p_token: formData.get("t") });
  redirect(`/unsubscribe?done=${data ? "1" : "0"}`);
}

export default async function UnsubscribePage({ searchParams }) {
  const { t, done } = await searchParams;
  return (
    <main className="app-container app-container--narrow">
      <h1>Email updates</h1>
      {done === "1" && <p>You&apos;re unsubscribed. Account emails such as password resets still reach you.</p>}
      {(done === "0" || (!done && !t)) && <p>That link didn&apos;t work.</p>}
      {!done && t && (
        <form action={unsubscribe}>
          <input type="hidden" name="t" value={t} />
          <button className="btn">Unsubscribe me</button>
        </form>
      )}
    </main>
  );
}
