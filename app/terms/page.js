import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/site";

export const metadata = { title: "Terms of Service — Coursemate" };

export default function TermsPage() {
  return (
    <main className="app-container" style={{ maxWidth: 720 }}>
      <p><a href="/">← Back to Coursemate</a></p>
      <h1>Terms of Service</h1>
      <p className="lede-sm">Last updated: December 2026</p>

      <div className="prose">
        <h2>1. Who we are</h2>
        <p>
          Coursemate ("we," "us," "the platform") is a study platform where students share lecture
          notes with others at their school. Uploaded notes are processed with AI into topics, tests
          and study aids.
        </p>

        <h2>2. Eligibility</h2>
        <p>
          You must be a currently enrolled student (or staff acting in an Admin capacity) at a
          participating school, and provide accurate information when signing up — including your
          school and department. You&apos;re responsible for keeping your login credentials secure and
          for all activity on your account.
        </p>

        <h2>3. Accounts and roles</h2>
        <p>Every account is a Student or an Admin.</p>

        <h2>4. Payments and access</h2>
        <p>
          Reading your school&apos;s notes is free, with limits on test attempts and monthly uploads.
          Premium is bought per course and raises those limits. Plans, prices and what each includes
          are shown on the Premium page before you pay. Pricing may change; changes don&apos;t affect
          access you have already paid for.
        </p>
        <p>
          Payments are made online through <strong>Paystack</strong>, our payment processor, using the
          payment options Paystack offers at checkout. Coursemate never sees or stores your card
          details or bank login. Your access unlocks automatically once Paystack confirms your
          payment. If you were charged and your access hasn&apos;t unlocked, email{" "}
          <a href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a> with your payment reference.
        </p>
        <p>
          <strong>Refunds:</strong> payments are generally non-refundable once access has been
          unlocked, except where required by law or for genuine errors (for example a duplicate
          payment, or a payment that did not unlock your access). Approved refunds are returned to
          your original payment method through Paystack, and the access that payment gave is removed.
        </p>

        <h2>5. EXP, streaks, leagues, and tournaments</h2>
        <p>
          EXP, streaks, league rankings, and tournament standings are gamified features with{" "}
          <strong>no cash value</strong> and are not redeemable for money. They exist to encourage
          engagement and may be adjusted, reset, or discontinued by us at any time without
          compensation. Premium days are not redeemable for money either.
        </p>

        <h2>6. Earned premium days and referrals</h2>
        <p>
          You can earn premium days by uploading notes that add something new, and when someone you
          invited buys their first premium pass. Rewards may be capped, are shown in the app, and may
          change. A referral reward is reversed if the payment it came from is refunded.
        </p>

        <h2>7. Content and conduct</h2>
        <p>You agree not to:</p>
        <ul>
          <li>Upload plagiarized, false, or intentionally misleading notes</li>
          <li>Harass, threaten, or abuse other users in forums or elsewhere on the platform</li>
          <li>Attempt to manipulate tests, ratings, EXP, leagues, or tournaments through fraud, self-dealing, or automation</li>
          <li>Share your account credentials or impersonate another person</li>
          <li>Use the platform for anything unlawful</li>
        </ul>
        <p>
          Only upload material you have the right to share. You keep any rights you have in what you
          upload, and you give Coursemate a licence to store, process (including with AI), adapt and
          show it to other users on the platform. This includes combining it, without your name, with
          material from other schools into a universal course note, including material uploaded before
          December 2026.
        </p>

        <h2>8. Reports and moderation</h2>
        <p>
          Users may report accounts or content to Admins, optionally with screenshot evidence. Admins
          may suspend or ban accounts found to violate these Terms. Suspended or banned accounts lose
          access to the platform.
        </p>

        <h2>9. No guarantee of outcomes</h2>
        <p>
          Coursemate provides a platform for student-shared and AI-processed study material. We don&apos;t guarantee
          the accuracy, completeness, or quality of this material, nor any particular academic
          outcome from using it.
        </p>

        <h2>10. Changes to these Terms</h2>
        <p>
          We may update these Terms as the platform evolves. Continued use after a change means you
          accept the updated Terms.
        </p>

        <h2>11. Contact</h2>
        <p>Questions about these Terms can be sent to <a href={SUPPORT_MAILTO}>{SUPPORT_EMAIL}</a>.</p>
      </div>
    </main>
  );
}