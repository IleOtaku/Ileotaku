"use client";
import { useMemo } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import toast from "react-hot-toast";
import { Search } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { ANIMATION_GENRES, type AnimationSeries } from "@/lib/animationCatalog";
import { setInMyList, useScreenLibrary } from "@/lib/animationProgress";
import { PosterCard } from "./screen/ScreenParts";
import { popularity, useScreenCatalog } from "./screen/useScreenCatalog";

const SORTS = [
  { id: "popular", label: "Popular" },
  { id: "new", label: "Newest" },
  { id: "az", label: "A–Z" },
] as const;
const TYPES = [
  { id: "", label: "All" },
  { id: "creator", label: "Originals" },
  { id: "open_license", label: "Open films" },
  { id: "anime", label: "Anime" },
  { id: "donghua", label: "Donghua" },
  { id: "african", label: "Made in Africa" },
] as const;

/** Browse / My List: a filterable poster grid. */
export default function ScreenBrowseClient({ mode = "browse" }: { mode?: "browse" | "list" }) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const { user, loading: authLoading } = useAuth();
  const { series, loading } = useScreenCatalog();
  const library = useScreenLibrary(authLoading ? undefined : user?.uid ?? null);
  const q = params.get("q") ?? "";
  const genre = params.get("genre") ?? "";
  const type = params.get("type") ?? "";
  const sort = params.get("sort") ?? (mode === "list" ? "added" : "popular");

  function setParam(key: string, value: string) {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(key, value); else next.delete(key);
    router.replace(`${pathname}${next.toString() ? `?${next}` : ""}`, { scroll: false });
  }
  const toggleList = (s: AnimationSeries) => {
    const has = !!library.list[s.id];
    setInMyList(user?.uid ?? null, s.id, !has)
      .then(() => toast.success(has ? "Removed from My List" : "Added to My List"))
      .catch(() => toast.error("Couldn't update My List."));
  };

  const results = useMemo(() => {
    const term = q.trim().toLowerCase();
    let list = mode === "list" ? series.filter((s) => library.list[s.id]) : series;
    if (term) list = list.filter((s) => [s.title, s.creatorName, s.synopsis, ...(s.genres ?? [])].join(" ").toLowerCase().includes(term));
    if (genre) list = list.filter((s) => s.genres?.includes(genre));
    if (type) list = list.filter((s) => s.source === type || s.kind === type);
    const sorted = [...list];
    if (sort === "added") sorted.sort((a, b) => (library.list[b.id] ?? 0) - (library.list[a.id] ?? 0));
    else if (sort === "new") sorted.sort((a, b) => (Date.parse(b.latestEpisodeAt || b.createdAt) || 0) - (Date.parse(a.latestEpisodeAt || a.createdAt) || 0));
    else if (sort === "az") sorted.sort((a, b) => a.title.localeCompare(b.title));
    else sorted.sort((a, b) => popularity(b) - popularity(a));
    return sorted;
  }, [series, library.list, mode, q, genre, type, sort]);

  const usedGenres = useMemo(() => ANIMATION_GENRES.filter((g) => series.some((s) => s.genres?.includes(g))), [series]);
  const sorts = mode === "list" ? [{ id: "added", label: "Recently added" }, ...SORTS] : SORTS;

  return (
    <div className="mx-auto max-w-screen-2xl px-4 pb-10 pt-20 sm:px-8 sm:pt-24" data-testid={mode === "list" ? "screen-my-list" : "screen-browse"}>
      <h1 className="font-cinzel text-3xl font-bold text-white sm:text-4xl">{mode === "list" ? "My List" : "Browse"}</h1>
      {mode === "list" && !user && !authLoading && (
        <p className="mt-2 font-noto text-sm text-muted">Saved on this device. Sign in to keep your list on every device.</p>
      )}

      <div className="mt-6 flex flex-col gap-4">
        <label className="flex max-w-md items-center gap-2 rounded-full bg-white/[0.06] px-4 py-2 ring-1 ring-white/10 focus-within:ring-gold/60">
          <Search className="h-4 w-4 text-white/50" />
          <input value={q} onChange={(e) => setParam("q", e.target.value)} placeholder="Search titles, creators, genres" aria-label="Search"
            className="min-w-0 flex-1 bg-transparent font-noto text-sm text-white outline-none placeholder:text-white/40" />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          {TYPES.map((t) => (
            <button key={t.id} type="button" onClick={() => setParam("type", t.id)}
              className={`rounded-full px-3.5 py-1.5 font-noto text-xs font-semibold transition ${type === t.id ? "bg-white text-black" : "bg-white/[0.06] text-white/75 hover:bg-white/15"}`}>
              {t.label}
            </button>
          ))}
          <span className="mx-1 hidden h-5 w-px bg-white/15 sm:block" />
          <select value={sort} onChange={(e) => setParam("sort", e.target.value)} aria-label="Sort"
            className="rounded-full bg-white/[0.06] px-3 py-1.5 font-noto text-xs text-white outline-none ring-1 ring-white/10">
            {sorts.map((s) => <option key={s.id} value={s.id} className="bg-bg2">{s.label}</option>)}
          </select>
        </div>
        {usedGenres.length > 0 && (
          <div className="scrollbar-hide -mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0">
            <button type="button" onClick={() => setParam("genre", "")}
              className={`shrink-0 rounded-md px-3 py-1.5 font-syne text-xs font-bold uppercase tracking-wide ${!genre ? "bg-gold text-bg" : "bg-white/[0.06] text-white/70 hover:text-white"}`}>All genres</button>
            {usedGenres.map((g) => (
              <button key={g} type="button" onClick={() => setParam("genre", genre === g ? "" : g)}
                className={`shrink-0 rounded-md px-3 py-1.5 font-syne text-xs font-bold uppercase tracking-wide ${genre === g ? "bg-gold text-bg" : "bg-white/[0.06] text-white/70 hover:text-white"}`}>{g}</button>
            ))}
          </div>
        )}
      </div>

      {loading || (mode === "list" && !library.ready) ? (
        <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-6">
          {Array.from({ length: 12 }).map((_, i) => <div key={i} className="aspect-[2/3] animate-pulse rounded-lg bg-white/[0.05]" />)}
        </div>
      ) : results.length === 0 ? (
        <p className="mt-12 text-center font-noto text-sm text-muted">
          {mode === "list" && !q && !genre && !type ? "Nothing saved yet. Tap the bookmark on any title to add it here." : "No titles match. Try a different search or filter."}
        </p>
      ) : (
        <div className="mt-8 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-4 lg:grid-cols-6 [&>div]:w-auto">
          {results.map((s) => (
            <PosterCard key={s.id} series={s} inList={!!library.list[s.id]} onToggleList={toggleList}
              progressPct={library.progress[s.id]?.duration ? Math.round((library.progress[s.id].position / library.progress[s.id].duration) * 100) : undefined} />
          ))}
        </div>
      )}
    </div>
  );
}
