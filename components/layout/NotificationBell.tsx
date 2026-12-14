"use client";

import { memo, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { isThisWeek, isToday } from "date-fns";
import {
  AtSign,
  Award,
  Ban,
  Bell,
  BookOpen,
  Cake,
  CheckCircle2,
  Coins as CoinsIcon,
  Dices,
  Eye,
  Flame,
  Hourglass,
  HeartCrack,
  Heart,
  Megaphone,
  MessageCircle,
  PartyPopper,
  Phone,
  PhoneMissed,
  RefreshCw,
  Trophy,
  Unlock,
  ShieldCheck,
  UserPlus,
  Users,
  Wallet,
  XCircle,
  type LucideIcon,
  Repeat2,
  ListVideo,
} from "lucide-react";
import { Modal } from "@/components/ui";
import { useAuth } from "@/hooks/useAuth";
import { markAllAsRead, markAsRead, subscribeToNotifications } from "@/lib/notifications";
import { playNotificationSound } from "@/lib/notificationSounds";
import { formatPostTimestamp } from "@/lib/utils";
import { NotificationType, type AppNotification } from "@/types";

// Beta feedback UI/UX: "Everywhere that emoji were used instead of icons should be changed to
// icons" — this map was purely structural chrome (a per-type glyph in the notification dropdown),
// not user-generated content, so it's an in-scope, low-risk swap to lucide icons.
const TYPE_ICON: Record<NotificationType, LucideIcon> = {
  [NotificationType.NEW_CHAPTER]: BookOpen,
  [NotificationType.COMMENT_REPLY]: MessageCircle,
  [NotificationType.COMMENT_LIKE]: Heart,
  [NotificationType.POST_LIKE]: Heart,
  [NotificationType.POST_REPOST]: Repeat2,
  [NotificationType.COINS_RECEIVED]: CoinsIcon,
  [NotificationType.PLATINUM_EXPIRING]: Hourglass,
  [NotificationType.PLATINUM_EXPIRED]: HeartCrack,
  [NotificationType.WORK_APPROVED]: CheckCircle2,
  [NotificationType.WORK_REJECTED]: XCircle,
  [NotificationType.NEW_FOLLOWER]: UserPlus,
  [NotificationType.ANNOUNCEMENT]: Megaphone,
  [NotificationType.ROULETTE_REMINDER]: Dices,
  [NotificationType.STREAK_WARNING]: Flame,
  [NotificationType.ACHIEVEMENT_UNLOCKED]: Trophy,
  [NotificationType.EARNINGS_MILESTONE]: Wallet,
  [NotificationType.BADGE_APPROVED]: Award,
  [NotificationType.MODERATION_ACTION]: Ban,
  [NotificationType.GROUP_REPORT_ESCALATED]: Ban,
  [NotificationType.GROUP_ADDED]: Users,
  [NotificationType.GROUP_MENTION]: AtSign,
  [NotificationType.OWNERSHIP_TRANSFER_REQUEST]: RefreshCw,
  [NotificationType.OWNERSHIP_TRANSFER_ACCEPTED]: CheckCircle2,
  [NotificationType.APPEAL_APPROVED]: PartyPopper,
  [NotificationType.APPEAL_DENIED]: Ban,
  [NotificationType.RESTRICTION_LIFTED]: Unlock,
  [NotificationType.AGE_VERIFICATION]: ShieldCheck,
  [NotificationType.PAYMENT_ISSUE]: Wallet,
  [NotificationType.PROFILE_VISIT]: Eye,
  [NotificationType.BIRTHDAY]: Cake,
  [NotificationType.INCOMING_CALL]: Phone,
  [NotificationType.MISSED_CALL]: PhoneMissed,
  [NotificationType.NEW_MESSAGE]: MessageCircle,
  [NotificationType.NEW_SERIES_PART]: ListVideo,
};

type GroupLabel = "Today" | "This Week" | "Earlier";

function groupLabelFor(createdAt: string): GroupLabel {
  const date = new Date(createdAt);
  if (isToday(date)) return "Today";
  if (isThisWeek(date)) return "This Week";
  return "Earlier";
}

interface NotificationItemProps {
  notification: AppNotification;
  onClick: () => void;
}

/** One row in the dropdown — memoized since the list re-renders on every unread-count change
 * (the real-time subscription), even though almost no individual row's own data actually changed. */
const NotificationItem = memo(function NotificationItem({ notification: n, onClick }: NotificationItemProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-bg4"
    >
      <span
        className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
        style={{ backgroundColor: n.isRead ? "transparent" : "#c4622d" }}
      />
      {n.imageURL ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          loading="lazy"
          src={n.imageURL}
          alt=""
          className="mt-0.5 h-9 w-9 shrink-0 rounded-full object-cover"
        />
      ) : (
        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-bg3 text-muted">
          {(() => {
            const Icon = TYPE_ICON[n.type] ?? Bell;
            return <Icon className="h-4 w-4" />;
          })()}
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block font-syne text-sm font-semibold text-text">{n.title}</span>
        <span className="block truncate font-noto text-xs text-muted">{n.body}</span>
        <span className="block font-noto text-[10px] text-muted/70">{formatPostTimestamp(n.createdAt)}</span>
      </span>
    </button>
  );
});

/** Bell icon + unread badge for the Navbar, with a real-time dropdown of the latest notifications. */
export default function NotificationBell() {
  const { user } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  // Beta feedback: "Clicking an announcement should show a modal popup of the full announcement
  // and the signed sender" — every other notification type still just navigates via actionURL.
  const [announcementModal, setAnnouncementModal] = useState<AppNotification | null>(null);
  // Beta feedback: "Notifications should have a custom sound of our own." Tracks the newest
  // notification id seen so far so the chime only ever plays for a genuinely NEW arrival, never
  // for the initial snapshot of an already-existing list on page load/refresh.
  const lastSeenIdRef = useRef<string | null>(null);
  const hasLoadedOnceRef = useRef(false);

  useEffect(() => {
    if (!user) {
      setNotifications([]);
      setUnreadCount(0);
      return;
    }
    return subscribeToNotifications(user.uid, (snapshot) => {
      const newestId = snapshot.notifications[0]?.id ?? null;
      // A call has its own ringtone (lib/notificationSounds.ts) — the notification chime is for everything else.
      if (hasLoadedOnceRef.current && newestId && newestId !== lastSeenIdRef.current && snapshot.notifications[0]?.type !== NotificationType.INCOMING_CALL) {
        playNotificationSound();
      }
      hasLoadedOnceRef.current = true;
      lastSeenIdRef.current = newestId;
      setNotifications(snapshot.notifications);
      setUnreadCount(snapshot.unreadCount);
    });
  }, [user]);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  if (!user) return null;

  async function handleItemClick(n: AppNotification) {
    setOpen(false);
    if (!n.isRead) {
      try {
        await markAsRead(user!.uid, n.id);
      } catch {
        // Navigation still proceeds even if the read-receipt write fails.
      }
    }
    if (n.type === NotificationType.ANNOUNCEMENT) {
      setAnnouncementModal(n);
      return;
    }
    router.push(n.actionURL);
  }

  async function handleMarkAllRead() {
    if (!user) return;
    try {
      await markAllAsRead(user.uid);
    } catch {
      // Non-fatal — the panel just stays as-is if the batch write couldn't go through.
    }
  }

  const groups: { label: GroupLabel; items: AppNotification[] }[] = (
    ["Today", "This Week", "Earlier"] as GroupLabel[]
  )
    .map((label) => ({
      label,
      items: notifications.filter((n) => groupLabelFor(n.createdAt) === label),
    }))
    .filter((g) => g.items.length > 0);

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Notifications"
        className="relative flex h-9 w-9 items-center justify-center rounded-full text-text/80 transition-colors hover:bg-bg3 hover:text-gold"
      >
        <Bell className="h-5 w-5" />
        {unreadCount > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-clay px-1 font-syne text-[10px] font-bold text-ivory">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className="glass absolute right-0 z-50 mt-2 w-[380px] max-w-[90vw] overflow-hidden rounded-xl"
          >
            <div className="flex items-center justify-between border-b border-bg4 px-4 py-3">
              <h3 className="font-cinzel text-sm text-gold">Notifications</h3>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="font-syne text-xs text-muted hover:text-gold"
                >
                  Mark all read
                </button>
              )}
            </div>

            <div className="max-h-[380px] overflow-y-auto">
              {notifications.length === 0 ? (
                <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
                  <CheckCircle2 className="h-8 w-8 text-muted" />
                  <p className="font-cinzel text-sm text-text">All Caught Up</p>
                  <p className="font-noto text-xs text-muted">No new notifications</p>
                </div>
              ) : (
                groups.map((group) => (
                  <div key={group.label}>
                    <p className="px-4 pb-1 pt-3 font-syne text-[10px] font-bold uppercase tracking-wide text-muted">
                      {group.label}
                    </p>
                    {group.items.map((n) => (
                      <NotificationItem key={n.id} notification={n} onClick={() => handleItemClick(n)} />
                    ))}
                  </div>
                ))
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <Modal
        open={!!announcementModal}
        onClose={() => setAnnouncementModal(null)}
        title={announcementModal?.title ?? "Announcement"}
      >
        <p className="whitespace-pre-wrap font-noto text-sm text-text">{announcementModal?.body}</p>
        <p className="mt-4 font-noto text-xs text-muted">
          — {announcementModal?.sentByName ?? "ÍléOtaku Team"}
          <span className="mx-1.5">·</span>
          {announcementModal && formatPostTimestamp(announcementModal.createdAt)}
        </p>
      </Modal>
    </div>
  );
}
