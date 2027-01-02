"use client";

import { useEffect, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import VideoList from "@/app/help/video-list";

// The videos pinned to one page. Shows nothing when there are none.
export default function PageGuide({ page }) {
  const [videos, setVideos] = useState([]);

  useEffect(() => {
    createClient()
      .from("help_videos")
      .select("id, title, youtube_id")
      .eq("page", page)
      .order("position")
      .order("created_at")
      .then(({ data }) => setVideos(data || []));
  }, [page]);

  if (!videos.length) return null;
  return (
    <div style={{ marginBottom: 16 }}>
      <VideoList videos={videos} />
    </div>
  );
}
