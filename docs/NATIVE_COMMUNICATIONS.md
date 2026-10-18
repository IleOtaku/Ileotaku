# Native communications services

The mobile 0.7.0 client uses the existing Firebase project, conversations, calls, groupCalls, stories and notification contracts. These additions do not require a Firestore data migration or client access to push credentials.

- `GET /api/calls/config`: authenticated, non-cacheable ICE settings from the existing TURN variables (`TURN_USERNAME`, `TURN_CREDENTIAL`, or the existing public equivalents). Matches the website's fallback configuration.
- `POST /api/livekit/token`: authenticates current conversation membership, rejects ended calls and returns the existing LiveKit token plus a `wss://` service URL. Configure `LIVEKIT_URL` or `NEXT_PUBLIC_LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`.
- `POST /api/notifications/native/register`: authenticated installation registration with timestamp leases so delayed requests from a previous account cannot overwrite newer registrations. Device records live in server-only `nativePushDevices`.
- `POST /api/notifications/send` with `native: true`: the existing recent-notification, recent-DM or super-admin authorization is still required. Native content is derived from persisted proof; user notification preferences apply. Native device tokens are independent of browser FCM tokens.

The server sends through Expo's push API and persists delivery tickets in server-only `nativePushReceipts`. `pushDispatches` suppresses duplicate proof/device sends; failed sends remain retryable. Configure `EXPO_ACCESS_TOKEN` only if enhanced Expo push security is enabled. No client credential is embedded in this repository.

On EAS, configure the mobile project's matching Firebase Android file as `GOOGLE_SERVICES_JSON` (file variable), plus FCM v1 credentials. iOS requires APNs credentials. The mobile app exposes an explicit notification toggle and safe native destination handling. Real device delivery remains an acceptance check after credentials and deployment are in place.

Receipts older than 15 minutes are checked during subsequent dispatches. `GET /api/cron/native-push-receipts` runs the same worker with `Authorization: Bearer <CRON_SECRET>`; schedule it every 15 minutes in the hosting scheduler to clean up during quiet periods. This change exposes the worker but does not provision a hosting schedule. Expo's `DeviceNotRegistered` response removes the obsolete registration.

Run `node --test scripts/native-push.test.cjs`, TypeScript, lint and the production build. The CI workflow includes the new behavioral suite. Test proof freshness, notification preferences, account switching, closed-app message alerts, stale call alerts and notification taps on signed native builds before broad release. Foreground call controls are implemented by the mobile client; OS-level CallKit/connection-service call controls are not provided here.
