# Background notification delivery

Android 0.12 registers `getDevicePushTokenAsync()` as provider `fcm`. The server uses its existing Firebase Admin service account to send visible, high-priority FCM notification payloads. The Firebase Android project in the APK must match the Firebase Admin project, and that service account must have FCM send permission. No separate Expo FCM credential upload is required for these registrations. Existing APKs and iOS registrations remain on Expo delivery.

Every unmuted DM can push, including chats with unread messages. Message IDs prove the exact committed send so a quick reply cannot invalidate the request. Android tray entries group by conversation, and notification taps identify the individual event. Category preferences, explicit mutes, blocking, private-message previews, recipient scoping and account-switch protection remain enforced.

The settings background test calls an authenticated, rate-limited endpoint for the current installation only. Next.js `after` waits 15 seconds on the server before sending. Return to the app to see provider acceptance or a sanitized delivery error. Acceptance alone does not prove OS presentation. Tokens and message contents are never included in diagnostics.

Install the new APK and open it once while signed in to migrate this device's registration. Test with the screen locked, the app in the background, and after dismissing it from Recents. Android's explicit Settings → Force stop disables deliveries until the app is opened again; this is distinct from closing it normally. Check notification permission/channel settings if the provider accepts delivery but nothing appears.

Validation: native/server contract tests cover native-token registration, OS-visible payload/channel/priority, exact-message authorization, unread chats, muted/blocked chats, duplicate dispatches, failure retries, account switches, and the delayed self-only test. Physical-device lock-screen confirmation remains required.
