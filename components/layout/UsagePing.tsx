"use client";

import { useEffect } from "react";
import { useAuth } from "@/hooks/useAuth";

const SENT = "ileotaku-usage-ping";
const VISITOR = "ileotaku-visitor-id";

function watDay(now = Date.now()) {
  return new Date(now + 3_600_000).toISOString().slice(0, 10);
}
function visitorId() {
  let id = localStorage.getItem(VISITOR);
  if (!id || !/^[A-Za-z0-9_-]{16,64}$/.test(id)) {
    id = crypto.randomUUID().replace(/-/g, "");
    localStorage.setItem(VISITOR, id);
  }
  return id;
}

/** Tells the server, once a day per account (or signed-out browser), that someone used the
 * website — the admin Usage tab compares this with the Android app. Sends no page or content. */
export default function UsagePing() {
  const { user, loading } = useAuth();
  useEffect(() => {
    if (loading) return;
    const who = user?.uid ?? "guest", stamp = `${watDay()}|${who}`;
    try { if (localStorage.getItem(SENT) === stamp) return; } catch { return; }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const token = user ? await user.getIdToken() : null;
        if (cancelled) return;
        const response = await fetch("/api/metrics/ping", {
          method: "POST",
          keepalive: true,
          headers: { "Content-Type": "application/json", "x-ileotaku-client": "web", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ visitorId: visitorId() }),
        });
        if (response.ok) localStorage.setItem(SENT, stamp);
      } catch { /* counted on the next visit */ }
    }, 4000);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [user, loading]);
  return null;
}
