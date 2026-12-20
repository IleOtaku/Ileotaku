"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import toast from "react-hot-toast";
import { Bell } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { getNotificationPermissionStatus, requestNotificationPermission } from "@/lib/fcm";
import { isAndroidUserAgent } from "@/lib/platform";

const DISMISSED_UNTIL_KEY = "ileotaku-notif-prompt-dismissed-until";
// On the Messages page the ask is different (messages and calls, not chapters), so dismissing it
// elsewhere doesn't silence it here and vice versa.
const DISMISSED_UNTIL_MESSAGES_KEY = "ileotaku-notif-prompt-messages-dismissed-until";
const DISMISS_DAYS = 7;

function dismissedRecently(key: string): boolean {
  try {
    const until = localStorage.getItem(key);
    return until !== null && Date.now() < Number(until);
  } catch {
    return false;
  }
}

/**
 * Subtle "Enable notifications" banner shown to a signed-in reader who hasn't been asked yet
 * (browser permission still "default") and hasn't dismissed this specific prompt in the last 7
 * days. Enabling calls the same requestNotificationPermission() the profile Settings
 * tab's own toggle uses, so either path leaves fcmTokens in the same state.
 */
export default function NotificationPrompt() {
  const { user, loading } = useAuth();
  const [visible, setVisible] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const pathname = usePathname();
  const inMessages = pathname?.startsWith("/messages") ?? false;
  const dismissKey = inMessages ? DISMISSED_UNTIL_MESSAGES_KEY : DISMISSED_UNTIL_KEY;

  useEffect(() => {
    if (loading || !user) {
      setVisible(false);
      return;
    }
    if (getNotificationPermissionStatus() !== "default") return;
    // On Android the app is where notifications live: GetAppPrompt asks instead, so the two
    // cards never stack. Web push stays available from Settings.
    if (isAndroidUserAgent(navigator.userAgent)) return;
    if (dismissedRecently(dismissKey)) return;
    setVisible(true);
  }, [loading, user, dismissKey]);

  function dismiss() {
    setVisible(false);
    try {
      localStorage.setItem(dismissKey, String(Date.now() + DISMISS_DAYS * 24 * 60 * 60 * 1000));
    } catch {
      // Non-fatal — worst case the banner reappears sooner than 7 days.
    }
  }

  async function handleEnable() {
    if (!user) return;
    setRequesting(true);
    try {
      const status = await requestNotificationPermission(user.uid);
      if (status === "granted") toast.success("Notifications enabled!");
      else if (status === "denied") toast.error("Notifications were blocked.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Couldn't enable notifications.");
    } finally {
      setRequesting(false);
      setVisible(getNotificationPermissionStatus() === "default");
    }
  }

  if (!visible) return null;

  return (
    <div
      className="fixed inset-x-0 bottom-0 z-[90] flex justify-center px-4 pb-4"
      style={{ paddingBottom: "max(1rem, env(safe-area-inset-bottom))" }}
    >
      <div className="glass flex w-full max-w-md items-center gap-3 rounded-2xl p-4 shadow-2xl">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gold/15 text-gold">
          <Bell className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-syne text-sm font-semibold text-text">
            {inMessages
              ? "Turn on notifications so you never miss a message or a call"
              : "Enable notifications to know when creators post new chapters"}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={dismiss}
            className="btn-ghost px-3 py-1.5 text-xs"
          >
            Not now
          </button>
          <button
            type="button"
            onClick={handleEnable}
            disabled={requesting}
            className="btn-primary px-3 py-1.5 text-xs"
          >
            Enable
          </button>
        </div>
      </div>
    </div>
  );
}

