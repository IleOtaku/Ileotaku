/** Notification types a recipient can switch off in Settings, and the preference that controls each. */
export const NOTIFICATION_PREFERENCE_KEYS: Record<string, string> = {
  NEW_CHAPTER: "newChapterFollowedCreator",
  COMMENT_REPLY: "commentReply",
  NEW_FOLLOWER: "newFollower",
  GROUP_MENTION: "mention",
  WORK_APPROVED: "workApprovedRejected",
  WORK_REJECTED: "workApprovedRejected",
  COINS_RECEIVED: "tipReceived",
  ANNOUNCEMENT: "announcements",
  PROFILE_VISIT: "profileVisit",
  POST_LIKE: "postLike",
};

/** Muted by the recipient's own Settings: the in-app notification still exists, the phone stays quiet. */
export function noticeMuted(type: string, preferences: unknown): boolean {
  const key = NOTIFICATION_PREFERENCE_KEYS[type];
  return !!key && !!preferences && typeof preferences === "object" && (preferences as Record<string, unknown>)[key] === false;
}
