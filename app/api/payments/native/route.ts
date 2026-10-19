import { randomUUID } from 'node:crypto';
import { getAuth } from 'firebase-admin/auth';
import { authenticate, handle, HttpError } from '@/lib/server/firebaseAdmin';
import { paystack, toKobo } from '@/lib/server/paystackServer';
import { nativeCatalog, nativeCheckoutItem } from '@/lib/nativeCommerce';
export const dynamic = 'force-dynamic';
export async function GET() { return Response.json(nativeCatalog(), { headers: { 'Cache-Control': 'no-store' } }); }
export async function POST(request: Request) {
  return handle(async () => {
    const caller = await authenticate(request);
    if (caller.profile.isBanned || Date.parse(String(caller.profile.suspendedUntil || '')) > Date.now()) throw new HttpError(403, 'Purchases are unavailable for this account.');
    const body = await request.json().catch(() => null);
    const item = nativeCheckoutItem(body);
    if (!item) throw new HttpError(400, 'Choose a current plan or coin pack.');
    if (body.item === 'verification' && ['creator', 'publisher'].includes(String(caller.profile.verifiedType))) throw new HttpError(400, 'Creator and publisher verification is already permanent.');
    const user = await getAuth().getUser(caller.uid);
    if (!user.email) throw new HttpError(400, 'Add an email address to your account before paying.');
    const reference = `ileotaku-native-${randomUUID()}`;
    const result = await paystack<{ authorization_url: string; reference: string }>('/transaction/initialize', {
      method: 'POST', body: JSON.stringify({ email: user.email, amount: toKobo(item.amountNGN), currency: 'NGN', reference, callback_url: 'https://www.ileotaku.com/payment/native', metadata: { ...item.metadata, uid: caller.uid } }), signal: AbortSignal.timeout(20000),
    });
    const url = new URL(result.data.authorization_url);
    if (url.origin !== 'https://checkout.paystack.com' || url.username || url.password || result.data.reference !== reference) throw new HttpError(502, 'The payment service returned an invalid checkout.');
    return Response.json({ reference, authorizationUrl: url.href, amountNGN: item.amountNGN }, { headers: { 'Cache-Control': 'no-store' } });
  });
}
