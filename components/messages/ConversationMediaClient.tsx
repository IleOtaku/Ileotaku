"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/hooks/useAuth";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { ArrowLeft, Loader2, MessageSquareText, Play, X } from "lucide-react";
import SharedMediaThumbnail from "./SharedMediaThumbnail";
import { getConversationMedia } from "@/lib/dms";
import { DMVideoMessage } from "@/components/messages/DMVideoMessage";
import ImageViewer from "@/components/messages/ImageViewer";
import type { DMMessage } from "@/types";

export interface ConversationMediaClientProps {
  conversationId: string;
}

/** WhatsApp-style Group Info redesign: "See all media" destination — every shared image/video in
 * this conversation, not just the last 12 GroupInfoPanel's own strip shows. */
export default function ConversationMediaClient({ conversationId }: ConversationMediaClientProps) {
  const { user } = useAuth();
  const tChat = useTranslations("chat");
  const router = useRouter();
  const [media, setMedia] = useState<DMMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [mediaError, setMediaError] = useState(false);
  const [imageViewer, setImageViewer] = useState<number | null>(null);
  const [videoViewer, setVideoViewer] = useState<DMMessage | null>(null);
  const imageMessages = media.filter((m) => m.mediaType !== "video");
  const goToMessage = (messageId: string) => {
    router.push(`/messages?open=${encodeURIComponent(conversationId)}&message=${encodeURIComponent(messageId)}`);
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setMediaError(false);
    getConversationMedia(conversationId, 500, user?.uid).then(result => {
      if (!cancelled) setMedia(result);
    }).catch(() => {
      if (!cancelled) setMediaError(true);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [conversationId, user?.uid]);

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <Link href="/messages" className="mb-4 flex items-center gap-1.5 font-noto text-sm text-muted hover:text-text">
        <ArrowLeft className="h-4 w-4" /> Back to Messages
      </Link>
      <h1 className="mb-6 font-cinzel text-2xl text-text">{tChat("sharedMedia")}</h1>
      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-muted" />
        </div>
      ) : mediaError ? (
        <p role="alert" className="py-16 text-center font-noto text-sm text-clay2">Could not load shared media. Check your connection and reopen the gallery.</p>
      ) : media.length === 0 ? (
        <p className="py-16 text-center font-noto text-sm text-muted">{tChat("emptyMedia")}</p>
      ) : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {media.map((m) =>
            m.mediaType === "video" ? (
              // A poster tile with a play button — tapping opens our own player, never the browser's controls.
              <button key={m.id} type="button" onClick={() => setVideoViewer(m)} aria-label={tChat("playVideo")} className="relative aspect-square w-full overflow-hidden rounded-lg bg-bg3">
                <SharedMediaThumbnail url={m.mediaUrl} isVideo />
                <span className="absolute inset-0 flex items-center justify-center">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-black/55 text-white">
                    <Play className="ml-0.5 h-4 w-4" fill="currentColor" />
                  </span>
                </span>
              </button>
            ) : (
              <button key={m.id} type="button" onClick={() => setImageViewer(imageMessages.findIndex((x) => x.id === m.id))} aria-label="Open photo" className="block aspect-square w-full overflow-hidden rounded-lg bg-bg3">
                <SharedMediaThumbnail url={m.mediaUrl} />
              </button>
            )
          )}
        </div>
      )}
      {imageViewer !== null && (
        <ImageViewer urls={imageMessages.map((m) => m.mediaUrl ?? "")} startIndex={Math.max(0, imageViewer)} onClose={() => setImageViewer(null)} onViewInChat={(index) => { const message = imageMessages[index]; if (message) goToMessage(message.id); }} />
      )}
      {videoViewer && (
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/90 p-4" onClick={() => setVideoViewer(null)}>
          <button type="button" onClick={() => setVideoViewer(null)} aria-label={tChat("close")} className="absolute right-4 top-4 text-white">
            <X className="h-6 w-6" />
          </button>
          <div className="flex max-h-[90dvh] flex-col gap-3 overflow-auto" onClick={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => goToMessage(videoViewer.id)} className="inline-flex items-center justify-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-2 text-sm text-white hover:bg-white/20" data-testid="video-go-to-chat"><MessageSquareText className="h-4 w-4" /> {tChat("viewInChat")}</button>
            <DMVideoMessage url={videoViewer.mediaUrl ?? ""} duration={videoViewer.mediaDuration} width={videoViewer.mediaWidth} height={videoViewer.mediaHeight} isOwn={false} />
          </div>
        </div>
      )}
    </div>
  );
}
