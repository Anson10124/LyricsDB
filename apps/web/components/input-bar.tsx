"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowRight, Link2, Music2, Search, X } from "lucide-react";
import { CoverImage } from "@/components/cover-image";
import { cn, formatDuration, isStreamingUrl } from "@/lib/utils";
import { exit, hover, press, spring } from "@/lib/motion";
import { searchDeezerTracks } from "@/lib/deezer";
import { findLibraryTracks } from "@/lib/api-client";
import { mergeSearchResults, type SearchHit } from "@/lib/search";

interface InputBarProps {
  onSearchUrl?: (url: string) => void;
  /** `cover` is the picked row's cover, for the flight to the picked card */
  onSelectTrack?: (track: SearchHit, cover: HTMLElement | null) => void;
  onOpenChange?: (isOpen: boolean) => void;
}


export function InputBar({
  onSearchUrl,
  onSelectTrack,
  onOpenChange,
}: InputBarProps) {
  const [query, setQuery] = useState("");
  const [isFocused, setIsFocused] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [results, setResults] = useState<SearchHit[]>([]);
  // The last search never got an answer, which isn't the same as no matches
  const [searchFailed, setSearchFailed] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState<number>(-1);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const searchDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);
  const currentQueryRef = useRef<string>("");
  // Each result row's cover, by index
  const coverRefs = useRef<(HTMLDivElement | null)[]>([]);

  const isUrl = isStreamingUrl(query);

  // Search Deezer, then check which of those songs are already stored
  useEffect(() => {
    currentQueryRef.current = query;
    setSelectedIndex(-1);

    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
    }
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;

    const trimmed = query.trim();

    if (!trimmed || isUrl) {
      setResults([]);
      setIsSearching(false);
      return;
    }

    if (trimmed.length < 2) {
      setResults([]);
      setIsSearching(false);
      return;
    }

    setIsSearching(true);
    setSearchFailed(false);

    searchDebounceRef.current = setTimeout(async () => {
      const abort = new AbortController();
      searchAbortRef.current = abort;

      let deezer: Awaited<ReturnType<typeof searchDeezerTracks>> = [];
      let deezerFailed = false;
      try {
        deezer = await searchDeezerTracks(trimmed, 50);
      } catch (err) {
        deezerFailed = true;
        console.error("Failed to search Deezer:", err);
      }

      // Ensure query hasn't changed while searching
      if (currentQueryRef.current.trim() !== trimmed || abort.signal.aborted) {
        return;
      }

      let library: Awaited<ReturnType<typeof findLibraryTracks>> = [];
      if (deezer.length > 0) {
        try {
          library = await findLibraryTracks(
            deezer.map((track) => ({
              platform: "deezer",
              id: String(track.id),
            })),
            abort.signal,
          );
        } catch (err) {
          if (abort.signal.aborted) return;
          // Results still show; they just won't be marked as cached
          console.error("Failed to check the library:", err);
        }
      }

      if (currentQueryRef.current.trim() !== trimmed || abort.signal.aborted) {
        return;
      }

      setResults(mergeSearchResults(library, deezer));
      setSearchFailed(deezerFailed);
      setIsOpen(true);
      setIsSearching(false);
    }, 280);

    return () => {
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
      }
      searchAbortRef.current?.abort();
    };
  }, [query, isUrl]);

  // Click outside to close dropdown
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  const handleClear = () => {
    setQuery("");
    setResults([]);
    setIsOpen(false);
    setSelectedIndex(-1);
    inputRef.current?.focus();
  };

  const handlePickTrack = (track: SearchHit, index: number) => {
    // Read before the dropdown closes and the row goes away
    const cover = coverRefs.current[index] ?? null;
    setIsOpen(false);
    onSelectTrack?.(track, cover);
  };

  const handleSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;

    if (isUrl) {
      setIsOpen(false);
      onSearchUrl?.(trimmed);
      return;
    }

    // If an item is selected with arrow keys
    if (selectedIndex >= 0) {
      const selected = results[selectedIndex];
      if (selected) {
        handlePickTrack(selected, selectedIndex);
        return;
      }
    }

    // If results are available, select the first match
    if (results.length > 0) {
      const first = results[0];
      if (first) {
        handlePickTrack(first, 0);
        return;
      }
    }

    // Direct search fallback
    onSearchUrl?.(trimmed);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && isOpen) {
      e.preventDefault();
      setIsOpen(false);
      return;
    }

    if (!isOpen || results.length === 0) {
      if (e.key === "Enter") {
        handleSubmit();
      }
      return;
    }

    // The list is taller than its box: keep the picked row in sight
    const moveTo = (index: number) => {
      e.preventDefault();
      setSelectedIndex(index);
      coverRefs.current[index]
        ?.closest("[data-result]")
        ?.scrollIntoView({ block: "nearest" });
    };

    if (e.key === "ArrowDown") {
      moveTo(selectedIndex + 1 >= results.length ? 0 : selectedIndex + 1);
    } else if (e.key === "ArrowUp") {
      moveTo(selectedIndex <= 0 ? results.length - 1 : selectedIndex - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      handleSubmit();
    }
  };

  const shouldShowDropdown =
    isOpen && !isUrl && query.trim().length >= 2;

  useEffect(() => {
    onOpenChange?.(shouldShowDropdown);
  }, [shouldShowDropdown, onOpenChange]);

  return (
    <div ref={containerRef} className="relative z-30 w-full max-w-2xl px-4">
      <form onSubmit={handleSubmit}>
        <motion.div
          animate={{ scale: isFocused || isOpen ? 1.015 : 1 }}
          transition={spring.bouncy}
          className={cn(
            "relative flex h-16 items-center gap-3 rounded-full pr-2 pl-6 transition-[background-color,box-shadow] duration-300 phone:h-14 phone:pl-5",
            isFocused || isOpen
              ? "bg-raised shadow-[0_0_0_3px_var(--primary)]"
              : "bg-card shadow-[0_0_0_1px_rgb(255_255_255/0.07)] hover:bg-raised",
          )}
        >
          <motion.div
            className="flex shrink-0 items-center justify-center text-muted-foreground"
            animate={isSearching ? { rotate: [0, -12, 12, 0] } : { rotate: 0 }}
            transition={isSearching ? { duration: 0.6, repeat: Infinity } : spring.bouncy}
          >
            <Search className={cn("size-5.5", (isFocused || isOpen) && "text-primary")} strokeWidth={2.5} />
          </motion.div>

          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (!isOpen && e.target.value.trim().length >= 2) {
                setIsOpen(true);
              }
            }}
            onFocus={() => {
              setIsFocused(true);
              if (query.trim().length >= 2 && !isUrl) {
                setIsOpen(true);
              }
            }}
            onBlur={() => setIsFocused(false)}
            onKeyDown={handleKeyDown}
            aria-label="Search songs or paste a link"
            placeholder="Search a song, or paste a link…"
            className="w-full min-w-0 bg-transparent text-lg font-medium placeholder:text-muted-foreground/70 focus:outline-none phone:text-base"
          />

          <div className="flex shrink-0 items-center gap-1.5">
            <AnimatePresence mode="popLayout">
              {query && (
                <motion.button
                  key="clear-button"
                  type="button"
                  onClick={handleClear}
                  initial={{ scale: 0.4, opacity: 0 }}
                  animate={{ scale: 1, opacity: 1 }}
                  exit={{ scale: 0.4, opacity: 0, transition: exit }}
                  whileTap={press}
                  transition={spring.snappy}
                  className="flex size-9 cursor-pointer items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-white/8 hover:text-foreground"
                  title="Clear"
                  aria-label="Clear"
                >
                  <X className="size-4.5" strokeWidth={2.5} />
                </motion.button>
              )}

              {query.trim() && (
                <motion.button
                  key="search-button"
                  type="submit"
                  initial={{ scale: 0.5, opacity: 0, x: 12 }}
                  animate={{ scale: 1, opacity: 1, x: 0 }}
                  exit={{ scale: 0.5, opacity: 0, x: 12, transition: exit }}
                  whileHover={hover}
                  whileTap={press}
                  transition={spring.snappy}
                  className="rond-hover flex h-12 cursor-pointer items-center gap-2 rounded-full bg-primary px-5 text-sm font-bold text-primary-foreground phone:h-10 phone:px-4"
                >
                  {isUrl ? (
                    <>
                      <Link2 className="size-4" strokeWidth={2.75} />
                      <span>Open link</span>
                    </>
                  ) : (
                    <>
                      <span>Search</span>
                      <ArrowRight className="size-4" strokeWidth={2.75} />
                    </>
                  )}
                </motion.button>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      </form>

      {/* Search results */}
      <AnimatePresence>
        {shouldShowDropdown && (
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.97, transition: { duration: 0.15 } }}
            transition={{ ...spring.bouncy, opacity: { duration: 0.15 } }}
            data-search-popup
            className="absolute top-[calc(100%+12px)] right-4 left-4 origin-top overflow-hidden rounded-(--site-r) bg-popover shadow-2xl shadow-black/60 ring-1 ring-white/8"
          >
            <div className="flex max-h-[min(380px,48vh,var(--search-results-max,380px))] flex-col gap-1 overflow-y-auto p-(--site-gutter)">
              {isSearching && results.length === 0 && (
                <div className="flex items-center justify-center gap-2 py-10 text-sm font-medium text-muted-foreground">
                  {[0, 1, 2].map((i) => (
                    <motion.span
                      key={i}
                      className="size-2 rounded-full bg-primary"
                      animate={{ y: [0, -6, 0] }}
                      transition={{ duration: 0.6, repeat: Infinity, delay: i * 0.12 }}
                    />
                  ))}
                  <span className="ml-1">Searching</span>
                </div>
              )}

              {!isSearching && results.length === 0 && (
                <div className="flex flex-col items-center justify-center gap-2 py-10 text-center">
                  <Music2 className="size-9 text-allo-pink" strokeWidth={2.25} />
                  <p className="text-base font-bold text-foreground">
                    {searchFailed ? "Search didn't answer" : "No songs found"}
                  </p>
                  <p className="max-w-xs text-sm text-muted-foreground">
                    {searchFailed
                      ? "Check your connection or ad blocker and try again, or paste a link to the song."
                      : "Try the title and the artist, or paste a Spotify, Apple Music, Deezer or YouTube link."}
                  </p>
                </div>
              )}

              {results.map((track, idx) => {
                const isSelected = selectedIndex === idx;
                const coverUrl = track.coverUrl;

                return (
                  <motion.div
                    key={track.key}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ ...spring.bouncy, delay: Math.min(idx, 8) * 0.03 }}
                    onClick={() => handlePickTrack(track, idx)}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    whileTap={{ scale: 0.98 }}
                    // Picked with the arrow keys and Enter, not a tab stop each
                    tabIndex={-1}
                    data-result
                    className={cn(
                      "group flex cursor-pointer items-center justify-between gap-3 rounded-(--site-row-r) p-(--site-gutter) text-left transition-colors",
                      isSelected ? "bg-white/8" : "hover:bg-white/5",
                    )}
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <motion.div
                        ref={(el) => {
                          coverRefs.current[idx] = el;
                        }}
                        animate={{ scale: isSelected ? 1.06 : 1, rotate: isSelected ? -3 : 0 }}
                        transition={spring.bouncy}
                        className="relative size-12 shrink-0 overflow-hidden rounded-(--site-thumb-r) bg-muted"
                      >
                        {coverUrl ? (
                          <CoverImage
                            src={coverUrl}
                            alt={track.album || track.title}
                            sizes="48px"
                          />
                        ) : (
                          <div className="flex size-full items-center justify-center text-muted-foreground">
                            <Music2 className="size-5" />
                          </div>
                        )}
                      </motion.div>

                      <div className="flex min-w-0 flex-1 flex-col">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[15px] font-bold text-foreground">
                            {track.title}
                          </span>
                          {track.explicit && (
                            <span
                              title="Explicit"
                              className="shrink-0 rounded-md bg-white/10 px-1.5 text-[10px] leading-4 font-bold text-muted-foreground"
                            >
                              E
                            </span>
                          )}
                          {track.library && (
                            <span
                              title="Already saved in the library"
                              className="shrink-0 rounded-md bg-allo-green/15 px-1.5 text-[10px] leading-4 font-bold text-allo-green"
                            >
                              Cached
                            </span>
                          )}
                        </div>
                        <div className="truncate text-sm text-muted-foreground">
                          {track.artist}
                          {track.album && (
                            <span className="text-muted-foreground/60"> · {track.album}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      <span className="text-xs font-medium text-muted-foreground tabular-nums phone:hidden">
                        {formatDuration(track.durationMs, "ms")}
                      </span>
                      <motion.span
                        animate={{ scale: isSelected ? 1 : 0.6, opacity: isSelected ? 1 : 0 }}
                        transition={spring.snappy}
                        className="flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground"
                      >
                        <ArrowRight className="size-4" strokeWidth={2.75} />
                      </motion.span>
                    </div>
                  </motion.div>
                );
              })}
            </div>

            {results.length > 0 && (
              <div className="flex items-center justify-end gap-1.5 border-t border-white/6 px-5 py-2.5 text-xs text-muted-foreground phone:hidden">
                <kbd className="rounded-md bg-white/8 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-foreground">↑</kbd>
                <kbd className="rounded-md bg-white/8 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-foreground">↓</kbd>
                to move,
                <kbd className="rounded-md bg-white/8 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-foreground">Enter</kbd>
                to pick
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
