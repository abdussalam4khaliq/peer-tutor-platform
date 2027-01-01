"use client";

import { useState } from "react";

// A video only loads when tapped, so the page costs almost no data until then.
export default function VideoList({ videos }) {
  const [playing, setPlaying] = useState(null);

  return videos.map((v) => (
    <div key={v.id} className="card" style={{ marginTop: 12 }}>
      <p style={{ margin: "0 0 8px", fontWeight: 600 }}>{v.title}</p>
      {playing === v.id ? (
        <div style={{ position: "relative", paddingTop: "56.25%", borderRadius: 8, overflow: "hidden" }}>
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${v.youtube_id}?autoplay=1`}
            title={v.title}
            style={{ position: "absolute", top: 0, left: 0, width: "100%", height: "100%", border: 0 }}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
          />
        </div>
      ) : (
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setPlaying(v.id)}>
          ▶ Watch
        </button>
      )}
    </div>
  ));
}
