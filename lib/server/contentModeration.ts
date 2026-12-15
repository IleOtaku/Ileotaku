/**
 * The content-ratings moderation queue (lib/contentRatings.ts). Manual by design: nothing here
 * calls a paid classifier. Admins see, in one list:
 *  - posts rated mature or explicit that nobody has reviewed yet (explicit ones are hidden until
 *    approved), and
 *  - posts with open user reports about their content, grouped per post. Three or more different
 *    reporters hold a post out of For You until it's reviewed (lib/server/feedPool.ts).
 *
 * Every decision is written to `moderationAudit` and closes the post's open reports.
 */
import type { Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import { HttpError } from "@/lib/server/firebaseAdmin";
import {
  CONTENT_REPORT_REASONS, MATURITY_LABEL, REPORT_HOLD_THRESHOLD, asMaturity, isMaturity, isRemoved,
  type Maturity,
} from "@/lib/contentRatings";
import { getPostVideoPoster } from "@/lib/feedMedia";
import { NoticeOutbox } from "./noticePush";

const FEED = "creatorFeed";
const REPORTS = "reports";
const AUDIT = "moderationAudit";
const ID = /^[A-Za-z0-9_-]{1,128}$/;

export interface QueuePost {
  id: string;
  uid: string;
  displayName: string;
  content: string;
  mediaType: string;
  thumbnail: string | null;
  videoUrl: string | null;
  attachments: string[];
  maturity: Maturity;
  maturityReview: "pending" | "approved" | null;
  maturityLockedAt: string | null;
  removedAt: string | null;
  aiGenerated: boolean;
  createdAt: string;
}

export interface QueueItem {
  post: QueuePost | null;
  postId: string;
  /** Why it's in the queue. */
  needsRating: boolean;
  reports: { total: number; reporters: number; reasons: Record<string, number>; details: string[]; oldestAt: string | null };
  /** Held out of For You by reports until someone decides. */
  held: boolean;
}

function queuePost(id: string, d: Record<string, unknown>): QueuePost {
  const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);
  return {
    id,
    uid: String(d.uid ?? ""),
    displayName: String(d.displayName ?? ""),
    content: String(d.content ?? "").slice(0, 600),
    mediaType: String(d.mediaType ?? "none"),
    thumbnail: getPostVideoPoster(d as { videoUrl?: string }) ?? (Array.isArray(d.attachments) ? String(d.attachments[0] ?? "") || null : null),
    videoUrl: str(d.videoUrl),
    attachments: Array.isArray(d.attachments) ? d.attachments.filter((a): a is string => typeof a === "string").slice(0, 10) : [],
    maturity: asMaturity(d.maturity),
    maturityReview: d.maturityReview === "pending" || d.maturityReview === "approved" ? d.maturityReview : null,
    maturityLockedAt: str(d.maturityLockedAt),
    removedAt: str(d.moderationRemovedAt),
    aiGenerated: d.aiGenerated === true,
    createdAt: String(d.createdAt ?? ""),
  };
}

/** Pure: groups open post reports by post. */
export function groupReports(reports: Array<Record<string, unknown>>): Map<string, QueueItem["reports"] & { contentReporters: number }> {
  const content = new Set<string>(CONTENT_REPORT_REASONS);
  const out = new Map<string, QueueItem["reports"] & { contentReporters: number; who: Set<string>; contentWho: Set<string> }>();
  for (const r of reports) {
    if (r.targetType !== "post" || r.status !== "pending" || typeof r.targetId !== "string") continue;
    const g = out.get(r.targetId) ?? { total: 0, reporters: 0, reasons: {}, details: [], oldestAt: null, contentReporters: 0, who: new Set(), contentWho: new Set() };
    g.total += 1;
    const reason = typeof r.reason === "string" ? r.reason : "other";
    g.reasons[reason] = (g.reasons[reason] ?? 0) + 1;
    if (typeof r.reporterId === "string") {
      g.who.add(r.reporterId);
      if (content.has(reason)) g.contentWho.add(r.reporterId);
    }
    if (typeof r.details === "string" && r.details.trim() && g.details.length < 5) g.details.push(r.details.trim().slice(0, 300));
    const at = typeof r.createdAt === "string" ? r.createdAt : null;
    if (at && (!g.oldestAt || at < g.oldestAt)) g.oldestAt = at;
    g.reporters = g.who.size;
    g.contentReporters = g.contentWho.size;
    out.set(r.targetId, g);
  }
  const clean = new Map<string, QueueItem["reports"] & { contentReporters: number }>();
  for (const [id, g] of out) {
    const { who: _who, contentWho: _cw, ...rest } = g;
    void _who; void _cw;
    clean.set(id, rest);
  }
  return clean;
}

/** Pure: most urgent first — held posts, explicit awaiting approval, most reporters, oldest. */
export function sortQueue(items: QueueItem[]): QueueItem[] {
  const rank = (i: QueueItem) => (i.held ? 0 : i.needsRating && i.post?.maturity === "explicit" ? 1 : i.reports.reporters > 0 ? 2 : 3);
  return [...items].sort((a, b) =>
    rank(a) - rank(b)
    || b.reports.reporters - a.reports.reporters
    || (a.reports.oldestAt ?? a.post?.createdAt ?? "").localeCompare(b.reports.oldestAt ?? b.post?.createdAt ?? ""));
}

export async function loadQueue(db: Firestore): Promise<{ items: QueueItem[]; counts: { needsRating: number; reported: number; held: number } }> {
  const [rated, reports] = await Promise.all([
    db.collection(FEED).where("maturityReview", "==", "pending").limit(300).get(),
    db.collection(REPORTS).where("status", "==", "pending").limit(2000).get(),
  ]);
  const grouped = groupReports(reports.docs.map((d) => d.data()));
  const posts = new Map<string, QueuePost>();
  for (const d of rated.docs) posts.set(d.id, queuePost(d.id, d.data()));
  const missing = [...grouped.keys()].filter((id) => !posts.has(id) && ID.test(id));
  for (let i = 0; i < missing.length; i += 100) {
    const refs = missing.slice(i, i + 100).map((id) => db.collection(FEED).doc(id));
    for (const snap of await db.getAll(...refs)) if (snap.exists) posts.set(snap.id, queuePost(snap.id, snap.data() ?? {}));
  }
  const ids = new Set([...posts.keys(), ...grouped.keys()]);
  const items: QueueItem[] = [];
  for (const id of ids) {
    const post = posts.get(id) ?? null;
    const g = grouped.get(id);
    const reportsSummary = g ? { total: g.total, reporters: g.reporters, reasons: g.reasons, details: g.details, oldestAt: g.oldestAt } : { total: 0, reporters: 0, reasons: {}, details: [], oldestAt: null };
    items.push({
      post,
      postId: id,
      needsRating: post?.maturityReview === "pending",
      reports: reportsSummary,
      held: (g?.contentReporters ?? 0) >= REPORT_HOLD_THRESHOLD && !(post && isRemoved({ moderationRemovedAt: post.removedAt })),
    });
  }
  const sorted = sortQueue(items);
  return {
    items: sorted,
    counts: {
      needsRating: sorted.filter((i) => i.needsRating).length,
      reported: sorted.filter((i) => i.reports.total > 0).length,
      held: sorted.filter((i) => i.held).length,
    },
  };
}

export type ModerationActionName = "approve" | "rerate" | "remove" | "restore" | "dismiss";

export interface ModerationInput {
  postId: unknown;
  action: unknown;
  maturity?: unknown;
  note?: unknown;
}

/**
 * Applies a moderator's decision to one post and closes its open reports, in one transaction.
 * approve: the creator's rating stands. rerate: the moderator's rating replaces it (and is locked).
 * remove: hidden from everyone but admins. restore: undo a removal. dismiss: reports were wrong.
 */
export async function moderatePost(db: Firestore, admin: { uid: string; name: string }, input: ModerationInput, now = new Date()) {
  const postId = typeof input.postId === "string" && ID.test(input.postId) ? input.postId : null;
  if (!postId) throw new HttpError(400, "Choose a post.");
  const action = input.action as ModerationActionName;
  if (!["approve", "rerate", "remove", "restore", "dismiss"].includes(action)) throw new HttpError(400, "Unknown moderation action.");
  if (action === "rerate" && !isMaturity(input.maturity)) throw new HttpError(400, "Choose a rating.");
  const note = typeof input.note === "string" ? input.note.trim().slice(0, 500) : "";
  if (action === "remove" && note.length < 3) throw new HttpError(400, "Say why the post is being removed. The creator sees this.");
  const at = now.toISOString();

  const postRef = db.collection(FEED).doc(postId);
  const reportSnap = await db.collection(REPORTS).where("targetId", "==", postId).limit(500).get();
  const openReports = reportSnap.docs.filter((d) => d.data().status === "pending" && d.data().targetType === "post");

  const notices = new NoticeOutbox();
  const result = await db.runTransaction(async (tx) => {
    notices.reset();
    const snap = await tx.get(postRef);
    if (!snap.exists) {
      // The post is gone (its author deleted it): only the reports are left to close.
      if (action !== "dismiss" && action !== "remove") throw new HttpError(404, "That post no longer exists.");
      for (const r of openReports) tx.update(r.ref, { status: "resolved", resolvedAt: at, resolvedBy: admin.uid, resolution: "post_deleted" });
      tx.create(db.collection(AUDIT).doc(), { postId, action, adminUid: admin.uid, adminName: admin.name, note, reports: openReports.length, postMissing: true, createdAt: at });
      return { postId, action, closedReports: openReports.length };
    }
    const d = snap.data() ?? {};
    const before = { maturity: asMaturity(d.maturity), maturityReview: d.maturityReview ?? null, removedAt: d.moderationRemovedAt ?? null };
    const patch: Record<string, unknown> = {};
    let reportStatus: "resolved" | "actioned" = "resolved";
    let notice: { title: string; body: string } | null = null;

    if (action === "approve") {
      patch.maturityReview = "approved";
      patch.maturityReviewedAt = at;
      patch.maturityReviewedBy = admin.uid;
    } else if (action === "rerate") {
      const level = input.maturity as Maturity;
      patch.maturity = level;
      patch.maturityReview = "approved";
      patch.maturityReviewedAt = at;
      patch.maturityReviewedBy = admin.uid;
      patch.maturityLockedAt = at;
      if (level !== before.maturity) {
        reportStatus = "actioned";
        notice = {
          title: "We changed your post's age rating",
          body: `A moderator rated your post ${MATURITY_LABEL[level]}${note ? `: ${note}` : "."}`,
        };
      }
    } else if (action === "remove") {
      if (before.removedAt) throw new HttpError(409, "This post is already removed.");
      patch.moderationRemovedAt = at;
      patch.moderationRemovedBy = admin.uid;
      patch.moderationNote = note;
      patch.forYouEligible = false;
      reportStatus = "actioned";
      notice = { title: "Your post was removed", body: `A moderator removed your post for breaking our content rules: ${note}` };
    } else if (action === "restore") {
      if (!before.removedAt) throw new HttpError(409, "This post isn't removed.");
      patch.moderationRemovedAt = FieldValue.delete();
      patch.moderationRemovedBy = FieldValue.delete();
      patch.moderationNote = FieldValue.delete();
      patch.forYouEligible = d.forYouEligibleBeforeRemoval ?? true;
    }
    if (action === "remove") patch.forYouEligibleBeforeRemoval = d.forYouEligible !== false;
    if (action === "restore") patch.forYouEligibleBeforeRemoval = FieldValue.delete();

    if (Object.keys(patch).length) tx.update(postRef, patch);
    for (const r of openReports) {
      tx.update(r.ref, {
        status: action === "restore" ? "resolved" : reportStatus,
        resolvedAt: at, resolvedBy: admin.uid, resolution: action,
        ...(action === "remove" ? { actionTaken: "delete_content" } : {}),
      });
    }
    tx.create(db.collection(AUDIT).doc(), {
      postId, authorUid: String(d.uid ?? ""), action, before,
      after: { maturity: patch.maturity ?? before.maturity, removed: action === "remove" ? true : action === "restore" ? false : !!before.removedAt },
      adminUid: admin.uid, adminName: admin.name, note, reports: openReports.length, createdAt: at,
    });
    if (notice && typeof d.uid === "string" && d.uid) {
      notices.write(tx, db.collection("users").doc(d.uid), {
        type: "MODERATION_ACTION", title: notice.title, body: notice.body,
        actionURL: action === "remove" ? "/help" : `/feed/${postId}`, sentByName: "ÍléOtaku Safety",
        isRead: false, createdAt: at,
      });
    }
    return { postId, action, closedReports: openReports.length };
  });
  await notices.flush();
  return result;
}

export async function recentDecisions(db: Firestore, take = 50): Promise<Array<Record<string, unknown>>> {
  const snap = await db.collection(AUDIT).orderBy("createdAt", "desc").limit(take).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}
