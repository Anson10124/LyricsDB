// Translations and pronunciations ("layers") for the player's language picker:
// the list a track has, the lyrics with chosen layers filled in, the choice
// remembered between songs, and labels.
import { matchLanguageTag, type SyncedLyricsPayload } from "@repo/types";
import { providerLabel } from "@/components/stats/stats-format";
import { apiFetch, getApiBaseUrl } from "@/lib/api-client";

export type LayerKind = "translation" | "pronunciation";

export interface LayerSummary {
  // null: the text stored with the lyrics, for a track whose layers of this
  // kind haven't been saved separately
  id: string | null;
  kind: LayerKind;
  lang: string;
  source: string;
  authorship: "human" | "machine" | "unknown";
  coverage: number | null;
  // The best layer of its language
  preferred: boolean;
}

// The layers a track has, or null when the list can't be had (an older API or
// database without layers): the player then works as before
// `fresh`: not a copy the browser kept (the editor, which may follow a save)
export async function fetchTrackLayers(
  trackId: string,
  { fresh = false } = {},
): Promise<LayerSummary[] | null> {
  try {
    const res = await apiFetch(
      `${getApiBaseUrl()}/api/tracks/${encodeURIComponent(trackId)}/layers`,
      fresh ? { cache: "no-cache" } : {},
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { layers?: LayerSummary[] };
    return Array.isArray(body.layers) ? body.layers : null;
  } catch {
    return null;
  }
}

// The track's lyrics with these layers in their translation and pronunciation
// slots, filled in by the API so every line matches the stored lyrics
export async function fetchLyricsWithLayers(
  trackId: string,
  layerIds: string[],
): Promise<SyncedLyricsPayload | null> {
  try {
    const res = await apiFetch(
      `${getApiBaseUrl()}/api/tracks/${encodeURIComponent(trackId)}/lyrics?format=json&layer=${layerIds
        .map(encodeURIComponent)
        .join(",")}`,
    );
    if (!res.ok) return null;
    const body = (await res.json()) as unknown;
    return Array.isArray(body) ? (body as SyncedLyricsPayload) : null;
  } catch {
    return null;
  }
}

// One stored layer's lines, one per line of the stored lyrics
export async function fetchLayerLines(
  trackId: string,
  layerId: string,
): Promise<Array<string | null> | null> {
  try {
    const res = await apiFetch(
      `${getApiBaseUrl()}/api/tracks/${encodeURIComponent(trackId)}/layers/${encodeURIComponent(layerId)}`,
      { cache: "no-cache" },
    );
    if (!res.ok) return null;
    const body = (await res.json()) as { lines?: Array<string | null> };
    return Array.isArray(body.lines) ? body.lines : null;
  } catch {
    return null;
  }
}

// The options for one kind: the best layer of each language
export function layerOptions(layers: readonly LayerSummary[] | null, kind: LayerKind): LayerSummary[] {
  return (layers ?? []).filter((layer) => layer.kind === kind && layer.preferred);
}

// ---------- the remembered choice ----------

// Per kind: whether it was on, and the languages chosen, latest first
export interface LayerPreference {
  on: boolean;
  langs: string[];
}

const storageKey = (kind: LayerKind) => `lyricsdb:layer:${kind}`;

export function readLayerPreference(kind: LayerKind): LayerPreference | null {
  try {
    const raw = window.localStorage.getItem(storageKey(kind));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<LayerPreference>;
    return {
      on: value.on === true,
      langs: Array.isArray(value.langs) ? value.langs.filter((l) => typeof l === "string").slice(0, 5) : [],
    };
  } catch {
    return null;
  }
}

export function saveLayerPreference(kind: LayerKind, choice: LayerSummary | null): void {
  try {
    const before = readLayerPreference(kind);
    const langs = choice
      ? [choice.lang, ...(before?.langs ?? []).filter((l) => l !== choice.lang)].slice(0, 5)
      : (before?.langs ?? []);
    window.localStorage.setItem(storageKey(kind), JSON.stringify({ on: Boolean(choice), langs }));
  } catch {
    // Private mode or storage full: the choice just isn't remembered
  }
}

// What a new song starts with: off unless the visitor turned this kind on
// before; then the language they chose last that the song has, else one of
// the browser's languages, else the text stored with the song (what the
// on/off button showed before languages could be chosen)
export function initialChoice(
  options: readonly LayerSummary[],
  preference: LayerPreference | null,
  browserLanguages: readonly string[],
): LayerSummary | null {
  if (!preference?.on || options.length === 0) return null;
  const available = options.map((o) => o.lang);
  for (const wanted of [preference.langs, browserLanguages]) {
    const lang = wanted.length > 0 ? matchLanguageTag(wanted, available) : null;
    if (lang) return options.find((o) => o.lang === lang) ?? null;
  }
  return options.find((o) => o.source === "legacy") ?? null;
}

// ---------- labels ----------

function displayName(lang: string, inLocale: string): string | null {
  try {
    return new Intl.DisplayNames([inLocale], { type: "language" }).of(lang) ?? null;
  } catch {
    return null;
  }
}

const SCRIPT_LABELS: Record<string, string> = {
  latn: "Romanized",
  kana: "Katakana",
  hira: "Hiragana",
  hang: "Hangul",
  cyrl: "Cyrillic",
};

// A translation is named in its own language ("Español", "简体中文"), so a
// reader finds theirs; a pronunciation by the script it's written in
// ("Romanized", "Katakana"): it reads the song's own language
export function layerLanguageLabel(layer: Pick<LayerSummary, "kind" | "lang">): string {
  if (!layer.lang) return layer.kind === "translation" ? "Translation" : "Pronunciation";
  if (layer.kind === "pronunciation") {
    const script = layer.lang.split("-").find((part, i) => i > 0 && part.length === 4);
    const label = script && SCRIPT_LABELS[script.toLowerCase()];
    if (label) return label;
    return displayName(layer.lang, "en") ?? layer.lang;
  }
  const name = displayName(layer.lang, layer.lang);
  if (!name || name === layer.lang) return layer.lang;
  return name.charAt(0).toLocaleUpperCase(layer.lang) + name.slice(1);
}

// The language's English name ("Simplified Chinese"), for the line under a
// translation named in its own language
export function layerEnglishName(layer: Pick<LayerSummary, "lang">): string | null {
  if (!layer.lang) return null;
  return displayName(layer.lang, "en");
}

const SOURCE_LABELS: Record<string, string> = {
  legacy: "Stored with the lyrics",
  community: "Community edit",
  opencc: "Converted from Simplified",
  "amll-db": "AMLL TTML DB",
};

// "NetEase", "Apple Music · automatic"
export function layerSourceLabel(layer: Pick<LayerSummary, "source" | "authorship">): string {
  const source = SOURCE_LABELS[layer.source] ?? providerLabel(layer.source);
  return layer.authorship === "machine" ? `${source} · automatic` : source;
}
