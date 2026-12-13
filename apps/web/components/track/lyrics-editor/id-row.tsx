"use client";

import type { ReactNode } from "react";
import { ExternalLink, Loader2, RotateCcw, Search } from "lucide-react";
import type { IdFieldConfig } from "@/components/track/lyrics-editor/id-fields";
import { cn } from "@/lib/utils";

// Fixed width, so Open and Search line up and the inputs keep one width
const openLinkClass =
  "inline-flex h-9 w-[5.5rem] shrink-0 items-center justify-center gap-1.5 rounded-full bg-white/10 px-3 text-xs font-medium text-white/75 transition-colors";

export function IdRow({
  config,
  value,
  original,
  changed,
  onChange,
  onSearch,
  searching = false,
  searchOpen = false,
  children,
}: {
  config: IdFieldConfig;
  value: string;
  original: string;
  changed: boolean;
  onChange: (value: string) => void;
  // Offered in place of Open while the box is empty
  onSearch?: () => void;
  searching?: boolean;
  searchOpen?: boolean;
  // The search results, shown under the row
  children?: ReactNode;
}) {
  const { field, label, placeholder, href } = config;
  const id = value.trim();
  const inputId = `track-id-${field}`;
  const openContent = (
    <>
      Open
      <ExternalLink className="size-3" />
    </>
  );

  return (
    <li className="py-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
        <div className="flex items-center gap-2 sm:w-32 sm:shrink-0 sm:flex-col sm:items-start sm:gap-1">
          <label htmlFor={inputId} className="text-sm font-semibold text-white/80">
            {label}
          </label>
          {changed && (
            <span className="rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-medium text-primary">
              {id ? "changed" : "will be removed"}
            </span>
          )}
        </div>

        <div className="flex min-w-0 flex-1 items-center gap-2">
          <input
            id={inputId}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={placeholder}
            spellCheck={false}
            autoComplete="off"
            className={cn(
              "h-9 min-w-0 flex-1 rounded-(--ed-control-r) bg-white/5 px-3 font-mono text-sm ring-1 ring-white/10 transition-[box-shadow,background-color] placeholder:text-white/20 focus:bg-white/[0.07] focus:ring-primary/60 focus:outline-none",
              changed && "ring-primary/40",
            )}
          />

          {/* Reset slot keeps its width so the inputs stay aligned */}
          <div className="flex size-9 shrink-0 items-center justify-center">
            {changed && (
              <button
                type="button"
                onClick={() => onChange(original)}
                aria-label={`Restore the saved ${label} ID`}
                title={original ? `Restore ${original}` : "Restore (no ID)"}
                className="flex size-9 cursor-pointer items-center justify-center rounded-full text-white/55 transition-colors hover:bg-white/10 hover:text-white"
              >
                <RotateCcw className="size-4" />
              </button>
            )}
          </div>

          {/* Opens what is typed, so a new ID can be checked before saving */}
          {href && id ? (
            <a
              href={href(id)}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open this ID on ${label}`}
              className={cn(openLinkClass, "hover:bg-white/20 hover:text-white")}
            >
              {openContent}
            </a>
          ) : onSearch ? (
            // No ID yet: look for this track on the platform instead
            <button
              type="button"
              onClick={onSearch}
              aria-expanded={searchOpen}
              aria-label={`Search ${label} for this track`}
              title={`Search ${label} for this track`}
              className={cn(
                openLinkClass,
                "cursor-pointer hover:bg-white/20 hover:text-white",
                searchOpen && "bg-white/20 text-white",
              )}
            >
              {searching ? (
                <Loader2 className="size-3 animate-spin" />
              ) : (
                <Search className="size-3" />
              )}
              Search
            </button>
          ) : (
            <span
              aria-hidden
              title={href ? "Enter an ID to open it" : undefined}
              className={cn(openLinkClass, href ? "opacity-40" : "invisible")}
            >
              {openContent}
            </span>
          )}
        </div>
      </div>
      {children}
    </li>
  );
}
