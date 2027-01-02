import NavMenu from "@/components/nav-menu";
import { SUPPORT_EMAIL, SUPPORT_MAILTO } from "@/lib/site";

export default function Home() {
  return (
    <>
      <header className="nav">
        <div className="wrap nav__row">
          <a className="nav__brand" href="/">
            <svg width="26" height="26" viewBox="0 0 26 26" fill="none">
              <rect x="2" y="4" width="16" height="20" rx="2" fill="#16233D" />
              <rect x="8" y="0" width="16" height="20" rx="2" fill="#2F6B52" fillOpacity="0.85" />
            </svg>
            Coursemate
          </a>
          <NavMenu />
        </div>
      </header>

      <section className="hero">
        <div className="wrap hero__grid">
          <div>
            <h1>
              Walk into your next test <span className="hero__mark">prepared</span>.
            </h1>
            <p className="lede">
              Coursemate turns your school&apos;s lecture notes into short topics, practice tests and a study plan.
            </p>
            <div className="hero__actions">
              <a className="btn-primary" href="/signup">Create a free account</a>
              <a className="btn-secondary" href="#how-it-works">See how it works</a>
            </div>
          </div>

          <div className="hero-art">
            <div className="scrap-card scrap-card--notes" aria-hidden="true">
              <span className="scrap-line" style={{ width: "78%" }} />
              <span className="scrap-line" style={{ width: "92%" }} />
              <span className="scrap-line" style={{ width: "55%" }} />
              <span className="scrap-line" style={{ width: "85%" }} />
              <span className="scrap-line" style={{ width: "40%", marginBottom: 0 }} />
            </div>
            <div className="hero-art__arrow" aria-hidden="true">becomes</div>
            <div className="scrap-card scrap-card--topics" aria-hidden="true">
              <div className="scrap-card__tag">CSC201</div>
              <div className="topic-row">
                <span className="topic-check">✓</span> Arrays &amp; pointers
              </div>
              <div className="topic-row">
                <span className="topic-check">✓</span> Linked lists
              </div>
              <div className="topic-row topic-row--locked">
                🔒 Recursion
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="how-it-works">
        <div className="wrap">
          <h2>Three steps to ready</h2>
          <p className="section-lede">Start with one course.</p>
          <div className="steps-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
            {[
              ["Add your notes", "Open your course, then upload a PDF or photos. They become topics for you and your schoolmates."],
              ["Practise", "Take topic tests with corrections and revise with flashcards."],
              ["Follow your plan", "Set your exam date and see what to study each day."],
            ].map(([title, body], i) => (
              <div className="step" key={title}>
                <span className="step__num">{i + 1}</span>
                <div>
                  <p className="step__title">{title}</p>
                  <p className="step__body">{body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section" id="why">
        <div className="wrap">
          <h2>More ways to prepare</h2>
          <p className="section-lede">Use what helps you. Some features need Premium.</p>
          <div className="feature-list">
            {[
              ["Mock exams and past questions", "Practise against the clock, and work through past papers shared at your school."],
              ["Study groups", "Group tests, a private scoreboard and short voice notes with friends."],
              ["Forums", "Ask your coursemates, and see what students at other schools are asking."],
              ["Universal course notes", "Premium: one course, combined from notes at several schools."],
              ["Earn premium days", "Upload new material, finish tasks or invite friends who subscribe."],
              ["Free to start", "Read your school’s notes and take each topic test once at no cost."],
            ].map(([title, body]) => (
              <div className="feature" key={title}>
                <p className="feature__title">{title}</p>
                <p className="feature__body">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section">
        <div className="wrap">
          <div className="referral">
            <div>
              <h3>Everyone gets a referral code</h3>
              <p>Share your link with classmates. When someone you invited buys their first premium pass, you earn premium days.</p>
            </div>
            <div className="referral-code">
              <div className="referral-code__label">Your referral link looks like</div>
              <div className="referral-code__value">virtualcoursemate.com.ng/signup?ref=7F3K9D2A</div>
            </div>
          </div>
        </div>
      </section>

      <section className="wrap footer-cta">
        <h2>Tests are coming. Start free.</h2>
        <div className="hero__actions">
          <a className="btn-primary" href="/signup">Create a free account</a>
        </div>
      </section>

      <footer className="wrap footer">
        <div>
          <a href="/login">Log in</a>
          <a href="/signup">Sign up</a>
          <a href="#how-it-works">How it works</a>
          <a href="/help">Video guides</a>
          <a href="/cgpa">CGPA calculator</a>
          <a href="/terms">Terms</a>
          <a href="/privacy">Privacy</a>
          <a href={SUPPORT_MAILTO}>Contact</a>
        </div>
        <div>© {new Date().getFullYear()} Coursemate</div>
      </footer>
    </>
  );
}