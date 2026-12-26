"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export default function VoiceNotes({ groupId }) {
  const [data, setData] = useState({});
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");
  const recorder = useRef(null);

  const load = useCallback(async () => {
    const { data } = await createClient().rpc("voice_list", { p_group: groupId });
    setData(data || {});
  }, [groupId]);
  useEffect(() => { load(); return () => { if (recorder.current?.state === "recording") recorder.current.stop(); }; }, [load]);

  async function send(url, options) {
    const res = await fetch(url, options);
    if (!res.ok) setError((await res.json().catch(() => ({}))).error || "Something went wrong");
    await load();
  }

  async function record(topic) {
    setError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream, { audioBitsPerSecond: 32000 });
      const chunks = [];
      rec.ondataavailable = (e) => chunks.push(e.data);
      const timer = setTimeout(() => rec.state === "recording" && rec.stop(), 60000);
      rec.onstop = async () => {
        clearTimeout(timer);
        stream.getTracks().forEach((t) => t.stop());
        setRecording(false);
        const query = new URLSearchParams({ group: groupId, ...(topic && { topic }) });
        await send(`/api/voice?${query}`, { method: "POST", headers: { "content-type": rec.mimeType }, body: new Blob(chunks, { type: rec.mimeType }) });
      };
      recorder.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      setError("Allow microphone access to record.");
    }
  }

  return (
    <section>
      <h2>Voice notes</h2>
      <p>Up to 60 seconds. They disappear after 3 days.</p>
      {error && <p role="alert">{error}</p>}
      {recording ? (
        <button className="btn" onClick={() => recorder.current.stop()}>Stop and send</button>
      ) : (
        <>
          <button className="btn btn-sm" onClick={() => record()}>Record</button>
          {(data.explain || []).map((t) => (
            <p key={t}>Your group is struggling with {t}, and you passed it. <button className="btn btn-sm" onClick={() => record(t)}>Explain it</button></p>
          ))}
        </>
      )}
      {(data.notes || []).map((n) => (
        <div key={n.id} className="card">
          <small>{n.name}{n.topic && ` explains ${n.topic}`} · {new Date(n.at).toLocaleString()}</small>
          <audio controls preload="none" src={`/api/voice?id=${n.id}`} style={{ display: "block", maxWidth: "100%" }} />
          {n.mine
            ? <button className="btn btn-sm btn-outline" onClick={() => send(`/api/voice?id=${n.id}`, { method: "DELETE" })}>Delete</button>
            : <button className="btn btn-sm btn-outline" onClick={() => window.confirm("Report this voice note?") && send(`/api/voice?id=${n.id}&report=1`, { method: "DELETE" })}>Report</button>}
        </div>
      ))}
    </section>
  );
}
