import type { Metadata } from "next";
import ConversationMediaClient from "@/components/messages/ConversationMediaClient";

export const metadata: Metadata = {
  title: "Shared Media",
};

export default async function ConversationMediaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ConversationMediaClient conversationId={id} />;
}
