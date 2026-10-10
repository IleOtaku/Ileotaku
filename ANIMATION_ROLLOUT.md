# ÍléOtaku Animation and Open Manga Rollout

## Safe launch sequence

1. Wait for PR #11 CI and Vercel checks and merge only when both pass.
2. Verify Vercel has CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET, NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME, and NEXT_PUBLIC_CLOUDINARY_UPLOAD_PRESET. Keep secrets server-side.
3. In GitHub Actions > Firebase release operations (main), run open-animation-dry-run. The importer checks the original Commons file metadata and refuses unverified rights.
4. Run import-open-animation using confirmation CONFIRM-ILEOTAKU-PRODUCTION. This manually creates credited, free Blender animated shorts and official Morevna anime watch links. It does not overwrite existing titles.
5. Check /animation and playback. The Morevna episodes deliberately link to the original creators rather than copying their soundtrack or hosting their own video on our CDN.
6. Run library-status. If the existing CC BY Pepper&Carrot comic collection has not been imported, run import-open-comic with the same confirmation, then check /manga/open-pepper-carrot.
7. Test creator dashboard > Animation and Admin > Animation: submit an ORIGINAL series, upload a video, verify it stays private in catalog, approve series, approve episode, then play it.
8. Test a copyright report and an admin takedown. Remove unauthorized video copies from the underlying media provider when investigating an infringement.

## Rights and anti-piracy

Free-to-read manga on MANGA Plus, Webtoon, Asura Scans or other sites do not provide redistribution licenses. Commercial anime such as Attack on Titan requires an explicit rightsholder distribution agreement. No automated third-party franchise scraping is performed.
The original creator must provide a rights basis and evidence URL. Every new series and uploaded episode defaults to PENDING and needs a moderator. Copyright complaints are logged for review.
Public Cloudinary delivery is not DRM. The site cannot prevent screenshots, screen recording, or source URL copying. All initial episodes remain FREE, and direct coin-locked episodes are deliberately disabled until signed/private video delivery and stronger rights verification are integrated.
Approved original-animation viewing receipts can contribute to the existing Platinum earnings pool, with a once-per-viewer-per-episode-per-month cap. Open license imports never accrue creator payouts. Further anti-fraud checks are needed before large payouts.

## Sources and credit

- Pepper&Carrot, David Revoy, CC BY 4.0: https://www.peppercarrot.com/
- Spring, Blender Studio, CC BY 4.0: https://studio.blender.org/projects/spring/pages/about/
- Sprite Fright, Blender Studio, CC BY 4.0: https://studio.blender.org/projects/sprite-fright/pages/about/
- Sintel, Blender Foundation, CC BY 3.0: https://durian.blender.org/about/
- Morevna, Morevna Project, CC BY-SA 4.0: https://morevnaproject.org/anime/episode-3/

Imported Commons film files remain served from Commons on this first rollout. Before broad commercial traffic, mirror permitted files onto your own licensed media CDN with proper attribution and CDN policies, rather than treating volunteer Wikimedia bandwidth as an unlimited streaming origin.