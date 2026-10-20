# Direct Android downloads

App stores are on hold. `/download-app` is the public installation page, linked from the header, home hero and footer. `/api/app/download` reads the current release on every request and redirects to the actual Expo APK artifact with `Cache-Control: no-store`. There is no web deployment or manual link edit after subsequent builds.

## One-time connection

1. Generate a random secret of at least 32 characters in a password manager or locally. Set it as **EAS_BUILD_WEBHOOK_SECRET** in this Vercel project's **Production** environment. Never prefix it with `NEXT_PUBLIC_`, commit it, or put it in a URL. Redeploy web main using the Production environment.
2. From an authenticated checkout of `IleOtaku/ileotaku-mobile`, register a **BUILD** webhook with `npx eas-cli@latest webhook:create`. Supply URL **https://www.ileotaku.com/api/app/build** and the **same secret** when prompted. `webhook:list` verifies registration; use `webhook:update` to change an existing matching hook rather than creating duplicates.
3. Build Android from mobile PR12's final source or main after merge, profile **release** (or the existing **preview**), using the existing Expo project and keystore. `release` inherits preview's Firebase environment and APK/signing settings. Keep `GOOGLE_SERVICES_JSON` in EAS's preview environment; no new Firebase or signing project is needed.
4. After the build finishes, verify `/download-app` shows its real app version and Android version code, and `/api/app/download` returns 307 to that build's APK. Check that a phone can download and update its existing installation. Finish this before announcing availability.

The webhook works for builds from Expo's GitHub interface, EAS CLI and GitHub Actions. No per-build manual publishing step is required. The endpoint ignores failed/canceled builds, iOS, store/AAB and development builds. It verifies Expo's `expo-signature` HMAC-SHA1 against the raw body, project UUID, package ID, direct build profile and APK artifact host/path. A Firestore transaction keeps `appReleases/android` at the highest version code, so retries and out-of-order delivery cannot roll it back. This collection is denied to client SDKs by the existing default Firestore rule; only the authenticated server path writes it. Server failures return 503 so EAS retries and the previous download remains intact.

The first completed build after this connection seeds the download. Existing successful builds can be rebuilt with the same source if their webhook predates setup. Nothing invents a signed APK or labels an old binary as 0.10.0. Until a valid release exists, the page says the download is being prepared. The APK stays on Expo's artifact CDN; if EAS reports an expiration date, expired artifacts are no longer advertised. Keep the latest release artifact available in Expo and do not delete it while it is live.

This updates the file offered on the website. Android still asks the person to install each downloaded update; it does not silently replace installed software. APKs cannot be installed on iOS, where the page links to the web reader.

## PWA retirement

The install banner, web-app manifest link/file and Apple standalone metadata are removed. `/sw.js` is retained solely for existing browser push subscriptions. It has no `fetch` handler, offline fallback or chapter caching. Activation and browser maintenance remove only the old `ileotaku-shell/static/dynamic/covers/chapters-*` HTTP caches. New visitors get no background service-worker registration until they opt into browser notifications. Explicit reader chapter saves in IndexedDB remain intact. Existing home-screen shortcuts cannot be uninstalled remotely; people may remove those themselves.

## Checks

`node --test scripts/app-release.test.cjs scripts/private-view-policy.test.cjs scripts/account-deletion.test.cjs` covers signed publishing, tampering/body bounds, rejected build classes, monotonic release ordering, retry after a database outage, safe/no-store download redirects, artifact expiration and notification-preserving cache retirement. The Vercel whole-app build and a real completed signed APK are separate release checks.
