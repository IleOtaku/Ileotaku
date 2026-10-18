import { timingSafeEqual } from 'node:crypto';
import { checkNativePushReceipts } from '@/lib/server/nativePush';
export const dynamic = 'force-dynamic';
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET, actual = request.headers.get('authorization') || '', expected = `Bearer ${secret}`;
  const actualBytes = Buffer.from(actual), expectedBytes = Buffer.from(expected);
  if (!secret || actualBytes.length !== expectedBytes.length || !timingSafeEqual(actualBytes, expectedBytes)) return Response.json({ success: false }, { status: 401 });
  await checkNativePushReceipts(); return Response.json({ success: true });
}
