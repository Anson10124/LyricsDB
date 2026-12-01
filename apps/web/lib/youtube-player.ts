// The parts of the YouTube IFrame Player API used here
// https://developers.google.com/youtube/iframe_api_reference

export const YT_STATE = {
  UNSTARTED: -1,
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
} as const;

export interface YouTubeApiPlayer {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  loadVideoById: (video: { videoId: string; startSeconds?: number }) => void;
  cueVideoById: (video: { videoId: string; startSeconds?: number }) => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  destroy: () => void;
}

interface YouTubePlayerOptions {
  videoId: string;
  width: string;
  height: string;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: () => void;
    onStateChange?: (event: { data: number }) => void;
    onError?: (event: { data: number }) => void;
    onAutoplayBlocked?: () => void;
  };
}

interface YouTubeApi {
  Player: new (
    element: HTMLElement,
    options: YouTubePlayerOptions,
  ) => YouTubeApiPlayer;
}

declare global {
  interface Window {
    YT?: Partial<YouTubeApi>;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const SCRIPT_URL = "https://www.youtube.com/iframe_api";

let apiPromise: Promise<YouTubeApi> | null = null;

/**
 * Loads YouTube's player script the first time it is needed.
 */
export function loadYouTubeApi(): Promise<YouTubeApi> {
  apiPromise ??= new Promise<YouTubeApi>((resolve, reject) => {
    if (window.YT?.Player) {
      resolve(window.YT as YouTubeApi);
      return;
    }
    window.onYouTubeIframeAPIReady = () => resolve(window.YT as YouTubeApi);
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onerror = () => {
      // Let the next call retry
      apiPromise = null;
      script.remove();
      reject(new Error("Could not load the YouTube player."));
    };
    document.head.appendChild(script);
  });
  return apiPromise;
}
