import type { LibraryLanguageCount, LibraryLanguageStats } from "@repo/types";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { AnimatedCount } from "./animated-value";
import { MeterRow } from "./coverage-card";
import { formatCount, languageLabel, writingSystemLabel } from "./stats-format";

// Rows shown per list; the rest are added up as "Other"
const TOP = 6;

function LanguageList({
  title,
  tracks,
  counts,
  label,
  total,
}: {
  title: string;
  // Tracks the list covers, shown beside the title (none for lyrics, where
  // every track with lyrics is in the list)
  tracks?: number;
  counts: LibraryLanguageCount[];
  label: (code: string) => string;
  total: number;
}) {
  const shown = counts.slice(0, TOP);
  const rest = counts.slice(TOP);
  const restCount = rest.reduce((sum, c) => sum + c.count, 0);

  return (
    <section className="flex flex-col gap-3">
      <h3 className="flex items-baseline justify-between gap-3 text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <span>{title}</span>
        {tracks !== undefined && (
          <span className="normal-case tracking-normal tabular-nums">
            <AnimatedCount value={tracks} /> tracks
          </span>
        )}
      </h3>
      {counts.length === 0 ? (
        <p className="py-4 text-sm text-muted-foreground">None yet</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {shown.map((c) => (
            <MeterRow key={c.code} label={label(c.code)} value={c.count} total={total} />
          ))}
          {restCount > 0 && (
            <li
              className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground"
              title={rest.map((c) => `${label(c.code)}: ${formatCount(c.count)}`).join("\n")}
            >
              <span>
                {rest.length} more {rest.length === 1 ? "language" : "languages"}
              </span>
              <span className="tabular-nums">
                <AnimatedCount value={restCount} />
              </span>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

export function LanguageCard({
  languages,
  withLyrics,
}: {
  languages: LibraryLanguageStats;
  withLyrics: number;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Languages</CardTitle>
        <CardDescription>
          Share of tracks with lyrics. A track can have several translations.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-8 md:grid-cols-3 md:gap-6">
        <LanguageList
          title="Lyrics"
          counts={languages.lyrics}
          label={languageLabel}
          total={withLyrics}
        />
        <LanguageList
          title="Translations"
          tracks={languages.translated}
          counts={languages.translations}
          label={languageLabel}
          total={withLyrics}
        />
        <LanguageList
          title="Pronunciations"
          tracks={languages.pronounced}
          counts={languages.pronunciations}
          label={writingSystemLabel}
          total={withLyrics}
        />
      </CardContent>
    </Card>
  );
}
