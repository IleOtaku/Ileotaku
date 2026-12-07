"use client";

import { Play } from "lucide-react";
import { AuraFrame } from "@/components/oba/AuraFrame";
import { PackBadge, StyledName } from "@/components/oba/FlairName";
import { previewEntrance } from "@/components/oba/ObaFx";
import { packItem, type FlairPack, type ResolvedFlair } from "@/lib/packs";

/** What wearing the whole pack would look like, for this person. */
export function packLook(pack: FlairPack, uid = "preview", displayName?: string): ResolvedFlair {
  return {
    uid, oba: false, accent: pack.accent, displayName,
    name: "gold", aura: "halo", entrance: "crown",
    packName: packItem(pack, "name"), packAura: packItem(pack, "aura"), packEntrance: packItem(pack, "entrance"),
    nameOn: true, auraOn: true, entranceOn: true,
  };
}

export default function PackPreview({ pack, name, photoURL, size = 88 }: {
  pack: FlairPack;
  name: string;
  photoURL?: string | null;
  size?: number;
}) {
  const look = packLook(pack, "preview", name);
  return (
    <div className="flex flex-col items-center gap-3 text-center">
      <AuraFrame flair={look} size={size}>
        {photoURL ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoURL} alt="" referrerPolicy="no-referrer" className="rounded-full object-cover" style={{ width: size, height: size }} />
        ) : (
          <div className="flex items-center justify-center rounded-full bg-bg3 font-cinzel text-gold" style={{ width: size, height: size, fontSize: size * 0.38 }}>
            {name.trim()[0]?.toUpperCase() ?? "?"}
          </div>
        )}
      </AuraFrame>
      <p className="flex max-w-full items-center gap-1.5 truncate font-cinzel text-xl font-bold">
        <StyledName look={look}>{name}</StyledName>
        {look.packName?.badge && <PackBadge item={look.packName} />}
      </p>
      <button type="button" onClick={() => previewEntrance(look, name, photoURL)} className="btn-ghost px-3 py-1.5 text-xs">
        <Play className="h-3.5 w-3.5" /> {pack.items.entrance.label}
      </button>
    </div>
  );
}
