"use client";

import { Search, X } from "lucide-react";

interface AdminSearchFieldProps {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  label: string;
  matches: number;
  total: number;
}

/** One consistent, mobile-friendly search control for all moderation queues. */
export default function AdminSearchField({
  value, onChange, placeholder, label, matches, total,
}: AdminSearchFieldProps) {
  return (
    <div className="rounded-2xl border border-gold/20 bg-bg2/80 p-3 sm:p-4">
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <label className="relative block min-w-0 flex-1">
          <span className="sr-only">{label}</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gold" />
          <input
            type="search"
            inputMode="search"
            autoComplete="off"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            aria-label={label}
            placeholder={placeholder}
            className="input-base w-full min-w-0 rounded-xl border-bg4 bg-bg pl-10 pr-10 text-base focus:border-gold sm:text-sm"
          />
          {value !== "" && (
            <button type="button" onClick={() => onChange("")}
              aria-label={`Clear ${label.toLowerCase()}`}
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-muted transition-colors hover:bg-bg3 hover:text-text">
              <X className="h-4 w-4" />
            </button>
          )}
        </label>
        <span role="status" aria-live="polite" className="shrink-0 font-noto text-xs text-muted sm:text-right">
          {value.trim() ? `${matches} matching of ${total}` : `${total} records`}
        </span>
      </div>
    </div>
  );
}
