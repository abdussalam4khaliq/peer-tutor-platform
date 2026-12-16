"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

// While an upload is being read by the AI, re-fetch the page every few seconds so its
// status (and any new notes) appear without the student reloading.
export default function AutoRefresh({ active, everyMs = 10000 }) {
  const router = useRouter();

  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(() => router.refresh(), everyMs);
    return () => clearInterval(timer);
  }, [active, everyMs, router]);

  return null;
}
