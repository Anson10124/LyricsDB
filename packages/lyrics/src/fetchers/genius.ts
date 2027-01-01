import https from "node:https";
import { brotliDecompressSync, gunzipSync, inflateSync } from "node:zlib";
import { currentAbortSignal, HttpError } from "@repo/music-resolver";
import * as cheerio from "cheerio";

export interface GeniusLyricsQuery {
  title: string;
  artist?: string;
}

const USER_AGENT = "LyricsDB/1.0 (https://github.com/lyricsdb)";
const TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 3;
const ALLOWED_HOSTS = new Set(["genius.com", "www.genius.com"]);

const NOISE =
  /\s*[([]\s*(?:feat\.?|ft\.?|featuring|with|official|lyrical|video|audio|music video|visualizer|mv|hd|4k|hq|full song)[^)\]]*[)\]]|\s*\b(?:official\s+(?:music\s+)?(?:video|audio)|lyrical(?:\s+video)?|full\s+song|music\s+video)\b/gi;
const TITLE_SEPARATOR = /\s+[-–—:]\s+/;
const YOU_MIGHT_ALSO_LIKE = /\d*You might also like/gi;
const TRAILING_EMBED = /\d*Embed\s*$/i;
const TRANSLATION_MARK =
  /translation|traduc|übersetzung|ubersetzung|turkce|türkçe|ceviri|polskie|romaniz|romanis/i;

interface GeniusSearchHit {
  title?: string;
  artist_names?: string;
  path?: string;
  url?: string;
  instrumental?: boolean;
  lyrics_state?: string;
}

export async function fetchGeniusLyrics(
  query: GeniusLyricsQuery,
): Promise<string | null> {
  const title = cleanQuery(query.title);
  const artist = cleanQuery(query.artist ?? "");
  if (!title) return null;

  const searchTitle = stripArtistPrefix(title, artist);
  const songUrl = await searchSongUrl(searchTitle, artist);
  if (!songUrl) return null;

  const html = await geniusGet(songUrl);
  if (!html) return null;
  return parseGeniusHtml(html);
}

export function parseGeniusHtml(html: string): string | null {
  const $ = cheerio.load(html);
  let containers = $("div[data-lyrics-container=true]");
  if (!containers.length) containers = $("div.lyrics");
  if (!containers.length) return null;

  let full = "";
  containers.each((_, el) => {
    const node = $(el);
    node
      .find(
        "[data-exclude-from-selection=true], .LyricsHeader__Container, .SongBioPreview__Container, .InreadAd__Container, button, script, style",
      )
      .remove();
    // Keep <br> as line breaks; ignore the page's own formatting whitespace
    node.find("br").replaceWith("[[BR]]");
    const text = node.text().replace(/\s+/g, " ").replaceAll("[[BR]]", "\n");
    if (text.trim()) full += `${text}\n`;
  });

  const cleaned = full
    .replaceAll("\u00A0", " ")
    .replaceAll("\u200B", "")
    .replaceAll("\uFEFF", "")
    .replace(YOU_MIGHT_ALSO_LIKE, "")
    .split(/\r?\n/)
    .map((line) => line.trim().replace(TRAILING_EMBED, "").trim());

  const lines: string[] = [];
  for (const line of cleaned) {
    if (line) lines.push(line);
    else if (lines.length > 0 && lines.at(-1) !== "") lines.push("");
  }
  while (lines.at(-1) === "") lines.pop();
  return lines.some(Boolean) ? lines.join("\n") : null;
}

export function pickGeniusSong(
  hits: GeniusSearchHit[],
  title: string,
  artist: string,
): GeniusSearchHit | null {
  const normTitle = normalize(title);
  const normArtist = normalize(artist);
  if (!normTitle) return null;

  let best: { hit: GeniusSearchHit; score: number } | null = null;
  for (const hit of hits) {
    if (hit.instrumental) continue;
    if (hit.lyrics_state && hit.lyrics_state !== "complete") continue;
    if (!isGeniusSongUrl(hit.url)) continue;

    const hitTitle = normalize(hit.title ?? "");
    const hitArtist = normalize(hit.artist_names ?? "");
    const titleExact = hitTitle === normTitle;
    const titleClose =
      titleExact ||
      hitTitle.includes(normTitle) ||
      normTitle.includes(hitTitle);
    if (!titleClose) continue;

    if (normArtist) {
      const artistClose =
        hitArtist === normArtist ||
        hitArtist.includes(normArtist) ||
        normArtist.includes(hitArtist);
      if (!artistClose) continue;
    }

    let score = titleExact ? 50 : 25;
    if (normArtist) score += hitArtist === normArtist ? 40 : 20;

    const haystack = `${hit.path ?? ""} ${hit.title ?? ""} ${hit.artist_names ?? ""}`;
    if (TRANSLATION_MARK.test(haystack) && !TRANSLATION_MARK.test(title)) {
      score -= 40;
    }
    if (score <= 0) continue;
    if (!best || score > best.score) best = { hit, score };
  }
  return best?.hit ?? null;
}

async function searchSongUrl(
  title: string,
  artist: string,
): Promise<string | null> {
  const query = `${artist} ${title}`.trim();
  const body = await geniusGet(
    `https://genius.com/api/search/multi?q=${encodeURIComponent(query)}`,
  );
  if (!body) return null;

  try {
    const root = JSON.parse(body) as {
      response?: { sections?: Array<{ type?: string; hits?: Array<{ result?: GeniusSearchHit }> }> };
    };
    const hits =
      root.response?.sections
        ?.find((section) => section.type === "song")
        ?.hits?.map((hit) => hit.result)
        .filter((hit): hit is GeniusSearchHit => Boolean(hit)) ?? [];
    return pickGeniusSong(hits, title, artist)?.url ?? null;
  } catch {
    return null;
  }
}

function cleanQuery(text: string): string {
  const cleaned = text
    .replace(/[♪♫★☆【】《》「」~_]/g, " ")
    .replace(NOISE, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || text.trim();
}

function stripArtistPrefix(title: string, artist: string): string {
  if (!artist) return title;
  const parts = title.split(TITLE_SEPARATOR);
  if (parts.length < 2) return title;
  const left = parts[0]!.trim();
  const right = parts.slice(1).join(" - ").trim();
  if (normalize(left) === normalize(artist) && right) return right;
  if (normalize(right) === normalize(artist) && left) return left;
  return title;
}

function normalize(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[’‘‛`]/g, "'")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}']+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isGeniusSongUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      ALLOWED_HOSTS.has(parsed.hostname) &&
      parsed.pathname.endsWith("-lyrics")
    );
  } catch {
    return false;
  }
}

async function geniusGet(url: string, redirects = 0): Promise<string | null> {
  const parsed = assertGeniusUrl(url);
  const signal = currentAbortSignal();
  signal?.throwIfAborted();

  const response = await request(parsed, signal);
  if (
    response.status >= 300 &&
    response.status < 400 &&
    response.location &&
    redirects < MAX_REDIRECTS
  ) {
    return geniusGet(new URL(response.location, parsed).toString(), redirects + 1);
  }

  if (response.status === 404) return null;
  if (response.status === 429) {
    throw new HttpError(
      "Genius HTTP 429 Too Many Requests",
      429,
      "Too Many Requests",
      parsed.toString(),
      response.retryAfter,
    );
  }
  if (response.status === 403 || response.challenged) {
    throw new HttpError(
      "Genius bot detected",
      response.status,
      "Forbidden",
      parsed.toString(),
    );
  }
  if (response.status < 200 || response.status >= 300) {
    throw new HttpError(
      `Genius HTTP ${response.status}`,
      response.status,
      "Error",
      parsed.toString(),
    );
  }
  return response.body;
}

function assertGeniusUrl(url: string): URL {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new Error(`Refusing non-Genius URL: ${parsed.hostname}`);
  }
  return parsed;
}

function request(
  url: URL,
  signal?: AbortSignal,
): Promise<{
  status: number;
  body: string;
  location?: string;
  retryAfter?: string;
  challenged: boolean;
}> {
  return new Promise((resolve, reject) => {
    const req = https.get(
      url,
      {
        headers: {
          "User-Agent": USER_AGENT,
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8",
          "Accept-Language": "en-US,en;q=0.9",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk) => chunks.push(chunk as Buffer));
        res.on("end", () => {
          try {
            const raw = Buffer.concat(chunks);
            const body = decodeBody(raw, res.headers["content-encoding"]);
            resolve({
              status: res.statusCode ?? 0,
              body,
              location: headerValue(res.headers.location),
              retryAfter: headerValue(res.headers["retry-after"]),
              challenged: headerValue(res.headers["cf-mitigated"]) === "challenge",
            });
          } catch (error) {
            reject(error);
          }
        });
      },
    );

    const onAbort = () => {
      req.destroy(signal?.reason instanceof Error ? signal.reason : new Error("aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    req.setTimeout(TIMEOUT_MS, () => {
      req.destroy(new Error("Genius request timed out"));
    });
    req.on("error", reject);
    req.on("close", () => signal?.removeEventListener("abort", onAbort));
  });
}

function decodeBody(raw: Buffer, encoding: string | string[] | undefined): string {
  const value = Array.isArray(encoding) ? encoding[0] : encoding;
  if (value === "gzip") return gunzipSync(raw).toString("utf8");
  if (value === "deflate") return inflateSync(raw).toString("utf8");
  if (value === "br") return brotliDecompressSync(raw).toString("utf8");
  return raw.toString("utf8");
}

function headerValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}
