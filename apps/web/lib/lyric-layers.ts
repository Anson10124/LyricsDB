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

// What the export sheet asks the API for, per kind: a layer by ID, "none"
// (left out), or nothing (the text stored with the lyrics)
export type LayerRequest = Record<LayerKind, { layerId: string } | "none" | null>;

// The query that asks for these layers ("layer=…&pronunciation=none"), or ""
// when every kind keeps its stored text
export function layerRequestQuery(request: LayerRequest): string {
  const ids = (Object.values(request) as LayerRequest[LayerKind][])
    .flatMap((value) => (value && value !== "none" ? [value.layerId] : []));
  const params = new URLSearchParams();
  if (ids.length > 0) params.set("layer", ids.join(","));
  for (const kind of ["translation", "pronunciation"] as const) {
    if (request[kind] === "none") params.set(kind, "none");
  }
  return params.toString();
}

// The track's lyrics as JSON with the layers a request chose in their slots
export async function fetchLyricsForRequest(
  trackId: string,
  request: LayerRequest,
): Promise<SyncedLyricsPayload | null> {
  const query = layerRequestQuery(request);
  try {
    const res = await apiFetch(
      `${getApiBaseUrl()}/api/tracks/${encodeURIComponent(trackId)}/lyrics?format=json${query ? `&${query}` : ""}`,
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

// A comma-separated list of language tags, as the embed's host page sends it
export function parseLanguageList(value: string | null | undefined): string[] {
  return (value ?? "")
    .split(",")
    .map((tag) => tag.trim())
    .filter((tag) => /^[A-Za-z0-9-]{1,35}$/.test(tag))
    .slice(0, 5);
}

const scriptOf = (lang: string) =>
  lang.split("-").find((part, i) => i > 0 && part.length === 4)?.toLowerCase() ?? null;

// The layer a host page asked for: the first of its languages there is (a
// pronunciation also by script alone, "Latn"), else the browser's language,
// else the stored text, else the first
export function hostChoice(
  options: readonly LayerSummary[],
  kind: LayerKind,
  wanted: readonly string[],
  browserLanguages: readonly string[],
): LayerSummary | null {
  for (const tag of wanted) {
    if (kind === "pronunciation" && /^[A-Za-z]{4}$/.test(tag)) {
      const hit = options.find((o) => scriptOf(o.lang) === tag.toLowerCase());
      if (hit) return hit;
      continue;
    }
    const lang = matchLanguageTag([tag], options.map((o) => o.lang).filter(Boolean));
    if (lang) return options.find((o) => o.lang === lang) ?? null;
  }
  return initialChoice(options, { on: true, langs: [] }, browserLanguages) ?? options[0] ?? null;
}

// How the embed's host page set one kind: on or off, and in which languages.
// Left empty, the player keeps its own choice.
export interface HostLayerSetting {
  on?: boolean;
  langs: string[];
}

// The embed's `translation=` / `pronunciation=` URL parameter: "on", "off" or
// a comma-separated list of languages (which turns it on)
export function parseLayerParam(value: string | undefined): HostLayerSetting {
  const text = value?.trim().toLowerCase() ?? "";
  if (!text) return { langs: [] };
  if (["off", "0", "false", "none"].includes(text)) return { on: false, langs: [] };
  if (["on", "1", "true"].includes(text)) return { on: true, langs: [] };
  const langs = parseLanguageList(value);
  return langs.length > 0 ? { on: true, langs } : { langs: [] };
}

// ---------- the remembered choice ----------

// Per kind: whether it was on, and the languages chosen, latest first
export interface LayerPreference {
  on: boolean;
  langs: string[];
}

// The player and the export sheet remember their choices apart: the player
// starts with both off, while exports keep the stored translation unless the
// visitor changes it
export type LayerPreferenceScope = "player" | "export";

const storageKey = (kind: LayerKind, scope: LayerPreferenceScope = "player") =>
  scope === "export" ? `lyricsdb:export-layer:${kind}` : `lyricsdb:layer:${kind}`;

export function readLayerPreference(
  kind: LayerKind,
  scope: LayerPreferenceScope = "player",
): LayerPreference | null {
  try {
    const raw = window.localStorage.getItem(storageKey(kind, scope));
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

export function saveLayerPreference(
  kind: LayerKind,
  choice: LayerSummary | null,
  scope: LayerPreferenceScope = "player",
): void {
  try {
    const before = readLayerPreference(kind, scope);
    // Turned off: the languages are kept for turning it back on. The text
    // stored with the lyrics (no language) clears them, so it stays chosen.
    const langs = !choice
      ? (before?.langs ?? [])
      : choice.lang
        ? [choice.lang, ...(before?.langs ?? []).filter((l) => l !== choice.lang)].slice(0, 5)
        : [];
    window.localStorage.setItem(storageKey(kind, scope), JSON.stringify({ on: Boolean(choice), langs }));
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
  opencc: "Converted",
  "amll-db": "AMLL TTML DB",
};

// "NetEase", "Apple Music · automatic"
export function layerSourceLabel(layer: Pick<LayerSummary, "source" | "authorship">): string {
  const source = SOURCE_LABELS[layer.source] ?? providerLabel(layer.source);
  return layer.authorship === "machine" ? `${source} · automatic` : source;
}
