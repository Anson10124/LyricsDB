import type { LyricsType, SyncedLyricsPayload, VocalType } from "@repo/types";
import type { LyricLayerCandidate } from "../utils/layers.js";

export interface ResolveLyricsContext {
  title: string;
  artist?: string;
  artists?: string[];
  album?: string;
  durationMs?: number;
  isrc?: string;
  deezerId?: string;
  neteaseId?: string;
  qqMusicId?: string;
  appleMusicId?: string;
  spotifyId?: string;
  musixmatchId?: string;
  onProgress?: (event: LyricsProgressEvent) => void;
}

// lyrics_searching: a source was started. lyrics_checked: it answered, `hit` when
// it had usable lyrics of that type, after elapsedMs. lyrics_found: the pick.
export interface LyricsProgressEvent {
  stage: "lyrics_searching" | "lyrics_checked" | "lyrics_found";
  provider: string;
  lyricsType?: LyricsType;
  status?: "searching" | "hit" | "miss" | "found";
  elapsedMs?: number;
}

export interface ResolvedLyricsResult {
  lyricsType: LyricsType;
  lyrics: SyncedLyricsPayload | string;
  source: string;
  provider: string;
  hasTranslation?: boolean;
  hasRomaji?: boolean;
  // Every translation and pronunciation the search saw, one per language and
  // source, to store as layers (the inline strings hold just one of each)
  layers?: LyricLayerCandidate[];
  // The lyrics' own language (detectLyricsLanguage), null when unclear
  lyricsLanguage?: string | null;
}

// One source's synced lyrics, listed for a person to choose from
export interface ListedLyricsCandidate extends ResolvedLyricsResult {
  lyrics: SyncedLyricsPayload;
  isComplete: boolean;
  lineCount: number;
  // 1-100, the best rated is listed first
  rating: number;
}

export interface CandidateEvaluation {
  candidate: ResolvedLyricsResult;
  isComplete: boolean;
  score: number;
  vocalTypes: Set<VocalType>;
  lineCount: number;
  wordCount: number;
  spanMs: number;
  coverageRatio: number;
  // Lines are sung after the track has ended: timed for a longer version
  // (extended mix, live take) rather than this recording
  overrunsTrack: boolean;
}
