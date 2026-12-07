"use client";

import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Check, CloudDownload, Loader2 } from "lucide-react";
import Link from "next/link";
import { useAuth } from "@/hooks/useAuth";
import { platinumActiveNow } from "@/lib/earlyAccess";
import { downloadProseChapter, isChapterDownloaded, type DownloadChapterMeta } from "@/lib/offlineReader";

/** Platinum: keep this prose chapter on the device to read with no connection (/offline.html). */
export default function ProseDownloadButton({ workId, chapterId, text, meta }: { workId: string; chapterId: string; text: string; meta: DownloadChapterMeta }) {
  const profile = useAuth((s) => s.profile);
  const [state, setState] = useState<{ id: string; status: "idle" | "saving" | "saved" } | null>(null);
  useEffect(() => {
    let active = true;
    isChapterDownloaded(chapterId).then((saved) => active && setState({ id: chapterId, status: saved ? "saved" : "idle" })).catch(() => {});
    return () => { active = false; };
  }, [chapterId]);
  const status = state?.id === chapterId ? state.status : "idle";

  if (!platinumActiveNow(profile)) {
    return (
      <Link href="/pricing#platinum" aria-label="Offline reading is a Platinum feature" title="Offline reading is a Platinum feature"
        className="shrink-0 rounded-full p-2 text-muted hover:bg-bg3 hover:text-plat">
        <CloudDownload className="h-5 w-5" />
      </Link>
    );
  }
  async function save() {
    if (status !== "idle") return;
    setState({ id: chapterId, status: "saving" });
    try {
      await downloadProseChapter(workId, chapterId, text, meta);
      setState({ id: chapterId, status: "saved" });
      toast.success("Saved for offline reading. Find it in Profile → Downloads, even with no connection.");
    } catch {
      setState({ id: chapterId, status: "idle" });
      toast.error("Couldn't save this chapter. Check your device storage and try again.");
    }
  }
  return (
    <button type="button" onClick={save} disabled={status !== "idle"}
      aria-label={status === "saved" ? "Saved for offline reading" : "Save for offline reading"}
      className={`shrink-0 rounded-full p-2 hover:bg-bg3 ${status === "saved" ? "text-green2" : "text-text hover:text-plat"}`}>
      {status === "saving" ? <Loader2 className="h-5 w-5 animate-spin" /> : status === "saved" ? <Check className="h-5 w-5" /> : <CloudDownload className="h-5 w-5" />}
    </button>
  );
}
