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
              Learn from the <span className="hero__mark">coursemate</span> who already aced it.
            </h1>
            <p className="lede">
              Coursemate turns lecture notes shared by students at your school into organised topics, tests and flashcards.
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
          <h2>How Coursemate works</h2>
          <p className="section-lede">Share notes, study them, and check what you have understood.</p>

          <div className="steps-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))" }}>
            <div className="step">
              <span className="step__num">1</span>
              <div>
                <p className="step__title">Find your course</p>
                <p className="step__body">Open a course at your school, or add it with the code your school uses.</p>
              </div>
            </div>
            <div className="step">
              <span className="step__num">2</span>
              <div>
                <p className="step__title">Read or upload notes</p>
                <p className="step__body">Upload a PDF or photos of your notes and they are turned into topics for your schoolmates.</p>
              </div>
            </div>
            <div className="step">
              <span className="step__num">3</span>
              <div>
                <p className="step__title">Test yourself</p>
                <p className="step__body">Take topic tests with corrections, revise with flashcards and plan your study.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="section" id="why">
        <div className="wrap">
          <h2>Why it's different</h2>
          <p className="section-lede">Coursemate isn't a general notes-sharing site. A few things are deliberate.</p>

          <div className="feature-list">
            <div className="feature">
              <p className="feature__title">Built around your school</p>
              <p className="feature__body">You see the courses and notes from your own school.</p>
            </div>
            <div className="feature">
              <p className="feature__title">Earn premium days</p>
              <p className="feature__body">Each upload that adds something new earns you days of premium features.</p>
            </div>
            <div className="feature">
              <p className="feature__title">Free to start</p>
              <p className="feature__body">Read your school’s notes and take each topic test once at no cost.</p>
            </div>
            <div className="feature">
              <p className="feature__title">Premium, one course at a time</p>
              <p className="feature__body">Pay only for the courses you want: unlimited test retakes, AI review of your mistakes and more uploads.</p>
            </div>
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
        <h2>Find your course. Start free.</h2>
        <div className="hero__actions">
          <a className="btn-primary" href="/signup">Create a free account</a>
        </div>
      </section>

      <footer className="wrap footer">
        <div>
          <a href="/login">Log in</a>
          <a href="/signup">Sign up</a>
          <a href="#how-it-works">How it works</a>
          <a href="/terms">Terms</a>
          <a href="/privacy">Privacy</a>
          <a href={SUPPORT_MAILTO}>Contact</a>
        </div>
        <div>© {new Date().getFullYear()} Coursemate</div>
      </footer>
    </>
  );
}