import type { Metadata } from "next";
import InviteJoinClient from "@/components/messages/InviteJoinClient";

export const metadata: Metadata = {
  title: "Join Group",
};

export default async function InvitePage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return <InviteJoinClient code={code} />;
}
