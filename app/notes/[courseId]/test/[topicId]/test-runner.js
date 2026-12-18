"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { posthog } from "@/lib/posthog";

function fromStored(a) {
  return {
    id: a.id,
    score_percent: Number(a.score_percent),
    passed: a.passed,
    correct_count: a.correct_count,
    total: a.total,
    earned_exp: a.earned_exp,
    results: a.results || [],
    ai_review: a.ai_review || null,
    fresh: false,
  };
}

export default function TestRunner({ topicId, courseId, isPremium, lastAttempt }) {
  const supabase = createClient();

  // loading | preparing | unavailable | taking | submitting | result | error
  const [phase, setPhase] = useState(lastAttempt ? "result" : "loading");
  const [attempt, setAttempt] = useState(null); // { id, questions }
  const [answers, setAnswers] = useState([]);
  const [result, setResult] = useState(lastAttempt ? fromStored(lastAttempt) : null);
  const [error, setError] = useState(null);
  const [reviewRequested, setReviewRequested] = useState(false);
  const pollCount = useRef(0);

  async function start({ silent = false } = {}) {
    if (!silent) {
      setError(null);
      setPhase("loading");
    }
    const { data, error: rpcError } = await supabase.rpc("start_school_test", { p_topic: topicId });
    if (rpcError) {
      setError(rpcError.message);
      setPhase("error");
      return;
    }
    if (data.status === "preparing") {
      setPhase("preparing");
      return;
    }
    if (data.status === "unavailable") {
      setPhase("unavailable");
      return;
    }
    setAttempt({ id: data.attempt_id, questions: data.questions });
    setAnswers(new Array(data.questions.length).fill(null));
    setResult(null);
    setReviewRequested(false);
    setPhase("taking");
  }

  // first visit with no finished attempt: start straight away
  useEffect(() => {
    if (!lastAttempt) start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the questions are being written in the background: check again every few seconds
  useEffect(() => {
    if (phase !== "preparing") return undefined;
    const timer = setInterval(() => start({ silent: true }), 8000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);

  // premium: wait for the personal review to appear
  const wrongCount = result ? result.total - result.correct_count : 0;
  useEffect(() => {
    if (phase !== "result" || !result || !isPremium || result.ai_review || wrongCount === 0) return undefined;
    if (!result.fresh && !reviewRequested) return undefined; // an old attempt: wait for the button
    pollCount.current = 0;
    const timer = setInterval(async () => {
      pollCount.current += 1;
      const { data } = await supabase.from("school_test_attempts").select("ai_review").eq("id", result.id).maybeSingle();
      if (data?.ai_review) {
        setResult((r) => (r ? { ...r, ai_review: data.ai_review } : r));
      }
      if (data?.ai_review || pollCount.current >= 20) clearInterval(timer);
    }, 6000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, result?.id, reviewRequested]);

  async function handleSubmit(e) {
    e.preventDefault();
    setError(null);
    if (answers.some((a) => a === null)) {
      setError("Please answer every question.");
      return;
    }
    setPhase("submitting");

    const { data, error: rpcError } = await supabase.rpc("submit_school_test", {
      p_attempt: attempt.id,
      p_answers: answers,
    });
    if (rpcError) {
      setError(rpcError.message);
      setPhase("taking");
      return;
    }

    posthog.capture("school_test_completed", {
      topic_id: topicId,
      passed: data.passed,
      score_percent: data.score_percent,
    });
    setResult({ ...data, id: attempt.id, ai_review: null, fresh: true });
    setPhase("result");
  }

  async function requestReview() {
    setError(null);
    const { error: rpcError } = await supabase.rpc("request_school_test_review", { p_attempt: result.id });
    if (rpcError) {
      setError(rpcError.message);
      return;
    }
    setReviewRequested(true);
  }

  // ---------------------------------------------------------------- views

  if (phase === "loading") return <p>Getting your questions...</p>;

  if (phase === "preparing") {
    return (
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Preparing your questions</h2>
        <p>
          The questions for this topic are being written from the notes. This usually takes a minute or two. This page
          checks again by itself.
        </p>
      </div>
    );
  }

  if (phase === "unavailable") {
    return (
      <div className="card">
        <p>We couldn&apos;t prepare questions for this topic just now. Please try again in a little while.</p>
        <a className="btn btn-sm" href={`/notes/${courseId}?topic=${topicId}`}>
          ← Back to the notes
        </a>
      </div>
    );
  }

  if (phase === "error") {
    return (
      <div className="card">
        <p>{error}</p>
        <div className="action-row">
          <a className="btn btn-sm" href={`/notes/${courseId}?topic=${topicId}`}>
            ← Back to the notes
          </a>
          {lastAttempt && (
            <a className="btn btn-outline btn-sm" href={`/notes/${courseId}/test/${topicId}`}>
              See my last result
            </a>
          )}
        </div>
      </div>
    );
  }

  if (phase === "result" && result) {
    return (
      <div>
        <div className="card">
          <h2 style={{ marginTop: 0 }}>{result.passed ? "You passed! 🎉" : "Not quite yet"}</h2>
          <p style={{ fontSize: 24, fontWeight: 600, margin: "0 0 4px" }}>{result.score_percent}%</p>
          <p style={{ color: "var(--ink-600)", margin: "0 0 12px" }}>
            {result.correct_count} of {result.total} correct. You need 80% to pass.
          </p>

          <div className="field-row">
            <span className="field-row__label">EXP earned</span>
            <span className="field-row__value">
              +{result.earned_exp}
              {result.fresh && result.reduced && " (reduced — already passed before)"}
            </span>
          </div>
          {result.fresh && (
            <div className="field-row">
              <span className="field-row__label">Current streak</span>
              <span className="field-row__value">
                🔥 {result.current_streak} day{result.current_streak === 1 ? "" : "s"}
              </span>
            </div>
          )}

          <div className="action-row" style={{ marginTop: 14 }}>
            <a className="btn btn-sm" href={`/notes/${courseId}?topic=${topicId}`}>
              Back to the notes
            </a>
            {isPremium && (
              <button type="button" className="btn btn-outline btn-sm" onClick={() => start()}>
                Retake with new questions
              </button>
            )}
          </div>
          {!isPremium && (
            <p style={{ fontSize: 13, color: "var(--ink-600)", margin: "12px 0 0" }}>
              Free accounts get one attempt per topic.{" "}
              <a href={`/premium?course=${courseId}`}>Premium</a> lets you retake tests with fresh questions and get a
              personal AI review of your mistakes.
            </p>
          )}
        </div>

        {isPremium && wrongCount > 0 && (
          <div className="card">
            <h3 style={{ marginTop: 0 }}>Your personal review</h3>
            {result.ai_review ? (
              <>
                <p>{result.ai_review.summary}</p>
                {result.ai_review.revise?.length > 0 && (
                  <ul style={{ paddingLeft: 20, margin: 0 }}>
                    {result.ai_review.revise.map((r, i) => (
                      <li key={i} style={{ marginBottom: 6 }}>
                        <strong>{r.focus}.</strong> {r.tip}
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : result.fresh || reviewRequested ? (
              <p style={{ margin: 0 }}>Writing your review... this takes about a minute.</p>
            ) : (
              <>
                <p style={{ marginTop: 0 }}>Get a short review of what to go back to, based on the questions you missed.</p>
                <button type="button" className="btn btn-sm" onClick={requestReview}>
                  Get my AI review
                </button>
              </>
            )}
          </div>
        )}

        {error && <p style={{ color: "red" }}>{error}</p>}

        <h2>Your answers</h2>
        {result.results.map((r, i) => (
          <div
            key={r.id}
            className="card"
            style={{ borderLeft: `4px solid ${r.correct ? "var(--moss, green)" : "red"}` }}
          >
            <p style={{ fontWeight: 600, marginTop: 0 }}>
              {i + 1}. {r.question}
            </p>
            {r.options.map((opt, idx) => {
              const isRight = idx === r.correct_index;
              const isPicked = idx === r.selected;
              return (
                <p
                  key={idx}
                  style={{
                    margin: "4px 0",
                    color: isRight ? "var(--moss, green)" : isPicked ? "red" : "inherit",
                    fontWeight: isRight || isPicked ? 600 : 400,
                  }}
                >
                  {isRight ? "✓ " : isPicked ? "✗ " : "• "}
                  {opt}
                  {isPicked && !isRight && " (your answer)"}
                  {isRight && " (correct answer)"}
                </p>
              );
            })}
            {r.selected === null && <p style={{ margin: "4px 0", color: "red" }}>You didn&apos;t answer this one.</p>}
            {r.explanation && <p className="lede-sm" style={{ margin: "8px 0 0" }}>{r.explanation}</p>}
          </div>
        ))}
      </div>
    );
  }

  if (!attempt) return <p>Getting your questions...</p>;

  return (
    <form onSubmit={handleSubmit}>
      <p style={{ color: "var(--ink-600)" }}>
        {attempt.questions.length} questions. You need 80% to pass.
        {!isPremium && " Free accounts get one attempt per topic, so take your time."}
      </p>

      {attempt.questions.map((q, i) => (
        <div key={q.id} className="card">
          <p style={{ fontWeight: 600, marginTop: 0 }}>
            {i + 1}. {q.question}
          </p>
          {q.options.map((opt, idx) => (
            <label key={idx} style={{ display: "flex", alignItems: "center", gap: 8, margin: "6px 0" }}>
              <input
                type="radio"
                name={q.id}
                checked={answers[i] === idx}
                onChange={() => setAnswers(answers.map((a, n) => (n === i ? idx : a)))}
                style={{ width: "auto" }}
              />
              {opt}
            </label>
          ))}
        </div>
      ))}

      {error && <p style={{ color: "red" }}>{error}</p>}

      <button type="submit" className="btn" disabled={phase === "submitting"}>
        {phase === "submitting" ? "Submitting..." : "Submit test"}
      </button>
    </form>
  );
}
