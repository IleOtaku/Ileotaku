# Native DM 0.9.0 companion

The mobile DM sprint adds view-once, timed, limited-total-view and daily controls for new authenticated photo/video/voice assets. This endpoint now enforces every mode in a Firestore transaction, checks fresh membership and deletion state after Cloudinary validation, and caps signed-link lifetime at the content expiry. Sender previews do not consume a recipient's view. Daily access uses the latest server receipt and resets at midnight UTC. Orphaned uploads consume no views.

Video conversation wallpapers render silently in the web thread and stop when hidden, outside the viewport or reduced motion is requested. Existing image/gradient wallpapers keep their shared fields. Both clients choose the latest daily-view record; old public media is not retroactively converted into authenticated storage.

No Firestore migration, rules deployment or new environment values are required. Deploy before mobile 0.9.0 protected-media acceptance. Existing Cloudinary service credentials are reused.

Validation: the four server behavioral tests cover concurrent view-budget exhaustion, per-recipient view once, sender previews, orphaned uploads, timed-link expiry, daily receipt rollover and membership removal during metadata validation. Run `node --test scripts/private-view-policy.test.cjs`. The route and helper also pass targeted strict TypeScript validation with the real Firebase Admin SDK. Full application compilation remains a Vercel preview gate.
