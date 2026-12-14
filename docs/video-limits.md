# Video length and size limits

All user video uploads are capped so Cloudinary storage stays predictable. The limits live in one
table, `lib/videoLimits.ts`, and are checked against the file's real length **before** any bytes
are uploaded. Over-long videos never reach Cloudinary.

| Where | Free | Platinum | Oba | File size |
|---|---|---|---|---|
| Feed posts | 3 min | 5 min | 10 min | 100 MB |
| Messages (DMs) | 1 min | 3 min | 5 min | 50 MB |
| Stories | 30 sec | 90 sec | 3 min | 50 MB |

- A referral-roulette Platinum pass counts as Platinum; Oba includes Platinum.
- The Clip Studio editor exports up to 3 minutes, which fits every feed tier.
- Story lengths are the membership perks already advertised (`MEMBERSHIP_LIMITS` in `lib/oba.ts`).
- If the browser can't read a file's length (a rare codec), only the size limit applies.
- The DM "File" attachment stays capped at 25 MB, and private (view-once) DM videos at 50 MB.
- Animation studio episodes are long-form creator uploads and aren't covered here.

To change a limit, edit the table. The error messages, upload hints and tests
(`scripts/test-video-limits.cjs`) all read from it.

## Limits of a browser-side check

Feed, story and normal DM uploads go straight from the browser to Cloudinary through the
**unsigned** upload preset. The app refuses over-long files, but someone who scripts uploads
directly against the public preset could skip that check. To close that gap you can:

1. Set file-size and format restrictions on the upload preset in the Cloudinary dashboard
   (Settings → Upload → Upload presets). This is a manual setting with no code involved.
2. Or move these uploads to signed uploads issued by the server, as private DM media already
   does.
