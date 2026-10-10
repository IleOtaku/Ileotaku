import { redirect } from "next/navigation";

/** Preserve old /ref/CODE links already shared before referrals were fixed.
 * The canonical share URL is /join?ref=CODE on ileotaku.com.
 */
export default async function LegacyReferralLink({
  params,
}: {
  params: Promise<{ code: string }>;
}) {
  const { code } = await params;
  if (!/^[A-Za-z0-9_-]{3,40}$/.test(code)) redirect("/auth/signup");
  redirect(`/join?ref=${encodeURIComponent(code)}`);
}
