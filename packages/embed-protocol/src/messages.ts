import { z } from "zod";

// Messages between a page that plays music (the host) and the LyricsDB embed in
// an iframe on it. The host knows the song and where it is; the embed only draws.
// Every message is tagged so other postMessage traffic on the page is ignored.

export const EMBED_MESSAGE_SOURCE = "lyricsdb";
export const EMBED_PROTOCOL_VERSION = 1;

// Platforms a host can name a song by, as /api/tracks accepts them
export const EMBED_PLATFORMS = [
  "apple",
  "spotify",
  "youtube",
  "deezer",
  "netease",
  "qq",
  "isrc",
] as const;
export type EmbedPlatform = (typeof EMBED_PLATFORMS)[number];

export const EMBED_BACKGROUNDS = ["cover", "transparent"] as const;
export type EmbedBackground = (typeof EMBED_BACKGROUNDS)[number];

const envelope = {
  source: z.literal(EMBED_MESSAGE_SOURCE),
  v: z.literal(EMBED_PROTOCOL_VERSION),
};

const positionMs = z.number().finite().min(0).max(24 * 60 * 60 * 1000);

// ---- Host -> embed ----

// The song now playing. Sending the same song again changes nothing.
export const trackMessage = z.object({
  ...envelope,
  type: z.literal("track"),
  platform: z.enum(EMBED_PLATFORMS),
  id: z.string().trim().min(1).max(64),
  title: z.string().max(300).optional(),
  artist: z.string().max(300).optional(),
  durationMs: positionMs.optional(),
});

// Nothing is playing, or what plays isn't a song (an ad, a podcast)
export const clearMessage = z.object({
  ...envelope,
  type: z.literal("clear"),
});

// Where playback is right now. Sent on play, pause, seek and song change, and
// every half second or so while playing.
export const timeMessage = z.object({
  ...envelope,
  type: z.literal("time"),
  positionMs,
  playing: z.boolean(),
});

export const configMessage = z.object({
  ...envelope,
  type: z.literal("config"),
  // Added to every position, for audio that runs ahead of or behind the lyrics
  offsetMs: z.number().finite().min(-10_000).max(10_000).optional(),
  // "cover" draws a flowing gradient from the artwork; "transparent" shows the
  // host page through
  background: z.enum(EMBED_BACKGROUNDS).optional(),
  // Show translated and romanized lines where the lyrics have them. Once the
  // host sends one of these, the embed follows it and hides its own button.
  translation: z.boolean().optional(),
  romanization: z.boolean().optional(),
  // Which language to show, as BCP 47 tags in order of preference, comma-
  // separated ("en", "zh-Hant,zh-Hans"). Naming one turns that kind on unless
  // translation/romanization is false; the embed hides its own button for it.
  // A pronunciation can also be named by its script alone ("Latn" is any
  // romanization). Without a match: the browser's language, then the stored text.
  translationLang: z.string().trim().max(100).optional(),
  pronunciationLang: z.string().trim().max(100).optional(),
});

export const hostMessage = z.discriminatedUnion("type", [
  trackMessage,
  clearMessage,
  timeMessage,
  configMessage,
]);

// ---- Embed -> host ----

export const readyMessage = z.object({
  ...envelope,
  type: z.literal("ready"),
});

export const EMBED_STATES = [
  "idle",
  "loading",
  "ready",
  "no-lyrics",
  "not-found",
  "rate-limited",
  "error",
] as const;
export type EmbedState = (typeof EMBED_STATES)[number];

export const statusMessage = z.object({
  ...envelope,
  type: z.literal("status"),
  state: z.enum(EMBED_STATES),
  // The song the state is about, so a late answer for an earlier song is ignored
  platform: z.enum(EMBED_PLATFORMS).optional(),
  id: z.string().max(64).optional(),
  retryAfterSec: z.number().finite().min(0).optional(),
  // False when the ID names a music video whose intro can shift the timing
  timingReliable: z.boolean().optional(),
});

// The visitor clicked a lyric line: the host should move its player there
export const seekMessage = z.object({
  ...envelope,
  type: z.literal("seek"),
  positionMs,
});

export const embedMessage = z.discriminatedUnion("type", [
  readyMessage,
  statusMessage,
  seekMessage,
]);

export type TrackMessage = z.infer<typeof trackMessage>;
export type ClearMessage = z.infer<typeof clearMessage>;
export type TimeMessage = z.infer<typeof timeMessage>;
export type ConfigMessage = z.infer<typeof configMessage>;
export type HostMessage = z.infer<typeof hostMessage>;
export type ReadyMessage = z.infer<typeof readyMessage>;
export type StatusMessage = z.infer<typeof statusMessage>;
export type SeekMessage = z.infer<typeof seekMessage>;
export type EmbedMessage = z.infer<typeof embedMessage>;

// Without the envelope, for building messages
type Body<T> = T extends unknown ? Omit<T, "source" | "v"> : never;
export type HostMessageBody = Body<HostMessage>;
export type EmbedMessageBody = Body<EmbedMessage>;

export function hostMsg(body: HostMessageBody): HostMessage {
  return {
    source: EMBED_MESSAGE_SOURCE,
    v: EMBED_PROTOCOL_VERSION,
    ...body,
  } as HostMessage;
}

export function embedMsg(body: EmbedMessageBody): EmbedMessage {
  return {
    source: EMBED_MESSAGE_SOURCE,
    v: EMBED_PROTOCOL_VERSION,
    ...body,
  } as EmbedMessage;
}

// The message if it is a valid one for the embed, otherwise null
export function parseHostMessage(data: unknown): HostMessage | null {
  const result = hostMessage.safeParse(data);
  return result.success ? result.data : null;
}

// The message if it is a valid one from the embed, otherwise null
export function parseEmbedMessage(data: unknown): EmbedMessage | null {
  const result = embedMessage.safeParse(data);
  return result.success ? result.data : null;
}
