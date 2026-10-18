import { authenticate, handle } from '@/lib/server/firebaseAdmin';
export const dynamic = 'force-dynamic';
/** Same relay configuration as web calls; credentials are delivered only to a signed-in user. */
export async function GET(request: Request) {
  return handle(async () => {
    await authenticate(request, 'user');
    const username = process.env.TURN_USERNAME || process.env.NEXT_PUBLIC_TURN_USERNAME;
    const credential = process.env.TURN_CREDENTIAL || process.env.NEXT_PUBLIC_TURN_CREDENTIAL;
    const relay = username && credential
      ? ['turn:a.relay.metered.ca:80', 'turn:a.relay.metered.ca:443?transport=tcp'].map(urls => ({ urls, username, credential }))
      : ['turn:openrelay.metered.ca:80', 'turn:openrelay.metered.ca:443?transport=tcp'].map(urls => ({ urls, username: 'openrelayproject', credential: 'openrelayproject' }));
    return Response.json({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, ...relay], relayConfigured: !!(username && credential) }, { headers: { 'Cache-Control': 'private, no-store' } });
  });
}
