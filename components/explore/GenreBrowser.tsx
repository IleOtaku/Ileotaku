"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { LANGUAGE_OPTIONS } from "@/lib/i18n";
import { proxyImg } from "@/lib/manga-api";
import { listAllCreatorWorks } from "@/lib/publishedSeries";
import { GENRES } from "@/lib/utils";
import type { MangaListItem } from "@/lib/apis/types";
import { Skeleton } from "@/components/ui";

const GENRE_EMOJIS: Record<string, string> = {
  Classics: "📜",
  Action: "⚔️",
  Adventure: "🗺️",
  Comedy: "😂",
  Drama: "🎭",
  Fantasy: "🐉",
  Folklore: "🪘",
  Historical: "🏛️",
  Horror: "👻",
  Isekai: "🌀",
  Josei: "🌸",
  "Martial Arts": "🥋",
  Mecha: "🤖",
  Mystery: "🔍",
  Mythology: "⚡",
  Psychological: "🧠",
  Romance: "💕",
  "School Life": "🎒",
  "Sci-Fi": "🚀",
  Seinen: "🗡️",
  Shoujo: "🌷",
  Shounen: "🔥",
  "Slice of Life": "🍵",
  Sports: "⚽",
  Superhero: "🦸",
  Supernatural: "👁️",
  Thriller: "🎯",
};

/** Genre chip grid — clicking a chip filters the creator catalog grid rendered directly below it. */
export default function GenreBrowser() {
  const [activeGenre, setActiveGenre] = useState<string | null>(null);
  const [workLanguage, setWorkLanguage] = useState("all");
  const catalogT = useTranslations("catalog");
  const [items, setItems] = useState<MangaListItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listAllCreatorWorks(activeGenre ?? undefined)
      .then((res) => {
        if (!cancelled) setItems(res);
      })
      .catch(() => {
        if (!cancelled) setItems([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeGenre]);

  const filteredItems = workLanguage === "all" ? items : items.filter(item => {
    const language = (item.language || "en").toLowerCase();
    const selected = workLanguage.toLowerCase();
    return language === selected || language === LANGUAGE_OPTIONS.find(opt => opt.value === selected)?.label.toLowerCase() || (selected === "fr" && language === "french");
  });

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <label htmlFor="catalog-language" className="font-syne text-xs text-muted">{catalogT("workLanguage")}</label>
        <select id="catalog-language" className="min-w-40 rounded-xl border border-gold/20 bg-bg2 px-3 py-2 font-noto text-xs text-text" value={workLanguage} onChange={e => setWorkLanguage(e.target.value)}>
          <option value="all">{catalogT("allLanguages")}</option>
          {LANGUAGE_OPTIONS.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 lg:grid-cols-9">
        {[...GENRES, "Classics"].map((genre) => {
          const active = activeGenre === genre;
          return (
            <button
              key={genre}
              type="button"
              onClick={() => setActiveGenre(active ? null : genre)}
              className={`flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-center transition-colors ${
                active ? "border-clay bg-clay/15" : "border-bg4 bg-bg2 hover:border-muted2"
              }`}
            >
              <span className="text-xl">{GENRE_EMOJIS[genre] ?? "📖"}</span>
              <span className={`font-noto text-[11px] ${active ? "text-clay2" : "text-muted"}`}>
                {genre}
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {loading ? (
          Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="aspect-[3/4] rounded-xl" />)
        ) : filteredItems.length === 0 ? (
          <p className="col-span-full font-noto text-sm text-muted">
            {activeGenre ? `No available titles tagged ${activeGenre} yet.` : "No titles available yet."}
          </p>
        ) : (
          filteredItems.slice(0, 12).map((item) => (
            <Link
              key={item.id}
              href={item.format?.toLowerCase() === "prose" ? `/story/${item.id}` : `/manga/${encodeURIComponent(item.id)}`}
              className="group overflow-hidden rounded-xl border border-bg4 bg-bg2"
            >
              <div className="aspect-[3/4] overflow-hidden bg-bg3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  loading="lazy"
                  src={proxyImg(item.image)}
                  alt={item.title}
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
              </div>
              <p className="truncate p-2 font-syne text-xs font-semibold text-text">{item.title}</p>
              <p className="px-2 pb-2 font-noto text-[10px] text-muted">{LANGUAGE_OPTIONS.find(opt => opt.value === item.language)?.label ?? item.language ?? "English"}</p>
            </Link>
          ))
        )}
      </div>
    </div>
  );
}
