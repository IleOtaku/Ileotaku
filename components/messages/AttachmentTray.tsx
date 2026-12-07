"use client";

import { Camera, File, Film, Gift, Image as ImageIcon, Send, Smile, Sticker } from "lucide-react";

export interface AttachmentTrayProps {
  open: boolean;
  onClose: () => void;
  onCamera: () => void;
  onPhotoVideo: () => void;
  onFile: () => void;
  onShareManga: () => void;
  onSharePost: () => void;
  onGif: () => void;
  onSticker: () => void;
  /** Present only when the other person can receive gifts (a monetised creator). */
  onGift?: () => void;
}

const ITEMS = [
  { key: "camera", label: "Camera", icon: Camera, color: "bg-clay2" },
  { key: "photoVideo", label: "Photo/Video", icon: ImageIcon, color: "bg-purple-500" },
  { key: "file", label: "File", icon: File, color: "bg-blue-500" },
  { key: "shareManga", label: "Share Manga", icon: Film, color: "bg-green-600" },
  { key: "sharePost", label: "Share Post", icon: Send, color: "bg-gold2" },
  { key: "gif", label: "GIF", icon: Smile, color: "bg-pink-500" },
  { key: "sticker", label: "Sticker", icon: Sticker, color: "bg-indigo-500" },
  { key: "gift", label: "Gift", icon: Gift, color: "bg-gradient-to-br from-amber-500 to-yellow-300" },
] as const;

/** DM Feature Overhaul (Part A): the paperclip button's attachment tray — a grid of every
 * attachment type, each just raising its own callback; MessagesClient.tsx owns the actual
 * pickers/uploads/sendDM calls each one triggers. (Voice recording is NOT here any more — the mic
 * button lives in the message input row, next to Send, like WhatsApp/Telegram/iMessage.) */
export default function AttachmentTray({
  open,
  onClose,
  onCamera,
  onPhotoVideo,
  onFile,
  onShareManga,
  onSharePost,
  onGif,
  onSticker,
  onGift,
}: AttachmentTrayProps) {
  if (!open) return null;

  const handlers: Record<(typeof ITEMS)[number]["key"], (() => void) | undefined> = {
    camera: onCamera,
    photoVideo: onPhotoVideo,
    file: onFile,
    shareManga: onShareManga,
    sharePost: onSharePost,
    gif: onGif,
    sticker: onSticker,
    gift: onGift,
  };

  return (
    <>
      <div className="fixed inset-0 z-10" onClick={onClose} />
      <div className="relative z-20 grid grid-cols-4 gap-3 border-t border-bg4 bg-bg2 p-4">
        {ITEMS.filter(({ key }) => handlers[key]).map(({ key, label, icon: Icon, color }) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              handlers[key]?.();
              onClose();
            }}
            className="flex flex-col items-center gap-1.5"
          >
            <span className={`flex h-12 w-12 items-center justify-center rounded-full text-white ${color}`}>
              <Icon className="h-5 w-5" />
            </span>
            <span className="font-noto text-[10px] text-muted">{label}</span>
          </button>
        ))}
      </div>
    </>
  );
}
