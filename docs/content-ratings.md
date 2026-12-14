# Content ratings and moderation

Feed posts (AI Shorts included) and animations carry one of three ratings. The logic lives in
`lib/contentRatings.ts`. Comics and novels keep their admin-set G/PG/PG-13/R scale (`lib/ageGate.ts`);
R counts as explicit.

| Rating | Who sees it | Who can post it |
| --- | --- | --- |
| General | Everyone, signed out included | Anyone |
| Mature 18+ | Signed-in people who are 18+ by their locked date of birth | Anyone |
| Explicit 18+ | Adults whose ID an admin checked **and** who turned explicit content on, after a moderator approves the post | Only ID-checked adults |

The creator picks the rating in the post composer or the animation studio. Mature and explicit posts
go into the moderation queue as `maturityReview: "pending"`. Mature posts show while they wait;
explicit posts stay hidden from everyone but their author until a moderator approves them. A creator
can raise a rating at any time; only a moderator can lower one, and a moderator's rating is locked.

## Where it's enforced

| Surface | How |
| --- | --- |
| For You, AI Shorts | Server (`lib/server/feedRanker.ts`): drops anything above the viewer's level, removed posts, explicit posts awaiting approval, and posts held by reports. |
| Feed search | Server: only General, live posts. Results are cached publicly, so nothing rated is searchable. |
| AI Shorts series player | Server (`loadSeries`): parts the viewer can't see are left out. |
| Animations | Server: the public catalog never lists explicit series; episode playback (`/api/animation/episodes`) and watch receipts refuse viewers below the series' rating. |
| Following, profiles, hashtags, sounds, saved, fan art, single post | Client: the post's media is replaced by a cover (`components/feed/RatedPostCover.tsx`) and never loads. |
| Search engines and link previews | R-rated works are left out of the sitemap, SEO pages and previews. |
| Writes | `firestore.rules`: values are checked, rated posts must start pending, only the server approves, explicit needs an ID-checked author, authors can only raise a rating, moderation fields are server-only. |

**Known limit:** feed posts are still public Firestore documents (the mobile app and many screens
query them directly), so someone using the raw Firestore API could read a rated post's media URL.
Closing that needs post media served through signed URLs; it's not done yet.

## Moderation queue

Admin → **Moderation** (`components/admin/AdminModerationTab.tsx`, `/api/admin/moderation`).
Super Admins and sub-admins can use it; accountants can't. Nothing is automated or paid for.

The queue shows:
- rated posts waiting for review, and
- posts with open user reports, grouped per post. People can now report a post as "Should be rated 18+".
  If 3 different people report a post for its content (`wrong_rating`, `inappropriate`, `underage`),
  it's held out of For You and AI Shorts until someone decides.

Decisions, each closing the post's open reports and written to `moderationAudit`:
- **Confirm**: the creator's rating stands.
- **Re-rate**: the moderator's rating replaces it and is locked. The creator gets a notification.
- **Remove**: a note is required; the post is hidden from everyone but admins, and the creator is told why.
- **Restore**: undoes a removal.
- **Dismiss reports**: the reports were wrong; the post is untouched.

Moderators can't review their own posts. Animation series get their rating confirmed in the existing
Animation review, and the moderator's choice is locked on approval.

## Deploying

The rules in `firestore.rules` must be deployed for the write checks to apply. Until then the app
writes the same fields, but a tampered client could skip the queue.
