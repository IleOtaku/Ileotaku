"use client";

import { useEffect, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Modal } from "@/components/ui";
import { GifServiceError, searchGifs, type TenorGif } from "@/lib/tenor";

export interface GifPickerProps {
  open: boolean;
  onClose: () => void;
  /** Raise above another overlay, e.g. the feed comment sheet. */
  zIndex?: number;
  onSelect: (gif: TenorGif) => void;
}

/** DM Feature Overhaul (Part A): search input + a grid of Tenor results, tap to send immediately
 * (no caption needed). Featured/trending GIFs show before the user types anything. */
export default function GifPicker({ open, onClose, onSelect, zIndex }: GifPickerProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<TenorGif[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const handle = setTimeout(() => {
      setLoading(true);
      searchGifs(query)
        .then((gifs) => { if (active) { setResults(gifs); setError(null); } })
        .catch((e: unknown) => {
          if (!active) return;
          setResults([]);
          setError(e instanceof GifServiceError && e.reason !== "upstream"
            ? "GIFs aren't available yet. The app's GIF service needs to be set up."
            : "GIFs are unavailable right now. Please try again in a moment.");
        })
        .finally(() => active && setLoading(false));
    }, 300);
    return () => { active = false; clearTimeout(handle); };
  }, [query, open]);

  return (
    <Modal open={open} onClose={onClose} title="Send a GIF" zIndex={zIndex}>
      <div className="flex flex-col gap-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search Tenor..."
            className="input-base w-full pl-9"
          />
        </div>

        {loading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-6 w-6 animate-spin text-muted" />
          </div>
        ) : error ? (
          <p role="alert" className="py-10 text-center font-noto text-sm text-muted">{error}</p>
        ) : results.length === 0 ? (
          <p className="py-10 text-center font-noto text-sm text-muted">
            No GIFs found — try another search.
          </p>
        ) : (
          <div className="grid max-h-96 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
            {results.map((gif) => (
              <button
                key={gif.id}
                type="button"
                onClick={() => {
                  onSelect(gif);
                  onClose();
                }}
                className="overflow-hidden rounded-lg bg-bg3"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img loading="lazy" src={gif.previewUrl} alt={gif.description} className="h-24 w-full object-cover" />
              </button>
            ))}
          </div>
        )}
      </div>
        <p className="text-right font-noto text-[10px] text-muted">Powered by Tenor</p>
    </Modal>
  );
}
