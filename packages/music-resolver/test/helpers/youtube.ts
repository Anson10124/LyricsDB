// YouTube Music responses, trimmed from real ones to what YouTube.js reads

export type VideoType = "ATV" | "OMV" | "UGC" | "OFFICIAL_SOURCE_MUSIC";

export interface FakeVideo {
  id: string;
  title: string;
  // An artist without a channel has a name but no link
  artists?: Array<{ name: string; linked?: boolean }>;
  album?: string;
  length?: string;
  type?: VideoType;
}

const watchConfig = (type: VideoType) => ({
  watchEndpointMusicSupportedConfigs: {
    watchEndpointMusicConfig: { musicVideoType: `MUSIC_VIDEO_TYPE_${type}` },
  },
});

const browse = (browseId: string, pageType: string) => ({
  browseEndpoint: {
    browseId,
    browseEndpointContextSupportedConfigs: {
      browseEndpointContextMusicConfig: {
        pageType: `MUSIC_PAGE_TYPE_${pageType}`,
      },
    },
  },
});

function bylineRuns({ artists = [], album }: FakeVideo) {
  const runs: object[] = [];
  artists.forEach(({ name, linked = true }, i) => {
    if (i > 0) runs.push({ text: " & " });
    runs.push({
      text: name,
      ...(linked ? { navigationEndpoint: browse(`UC_${name}`, "ARTIST") } : {}),
    });
  });
  if (album) {
    if (runs.length > 0) runs.push({ text: " • " });
    runs.push({
      text: album,
      navigationEndpoint: browse("MPREb_album", "ALBUM"),
    });
  }
  return runs;
}

const artwork =
  "https://yt3.googleusercontent.com/cover=w120-h120-l90-rj";

const queueVideo = (video: FakeVideo) => ({
  playlistPanelVideoRenderer: {
    title: { runs: [{ text: video.title }] },
    longBylineText: { runs: bylineRuns(video) },
    shortBylineText: {
      runs: [
        { text: (video.artists ?? []).map((a) => a.name).join(" & ") },
      ],
    },
    thumbnail: {
      thumbnails: [{ url: artwork, width: 120, height: 120 }],
    },
    lengthText: { runs: [{ text: video.length ?? "3:33" }] },
    selected: true,
    navigationEndpoint: {
      watchEndpoint: { videoId: video.id, ...watchConfig(video.type ?? "ATV") },
    },
    videoId: video.id,
  },
});

// What /next returns: the video's queue, or a queue without content for a bad ID
export function nextResponse(video: FakeVideo | null, wrapped = false) {
  const item = video && queueVideo(video);
  return {
    responseContext: {},
    contents: {
      singleColumnMusicWatchNextResultsRenderer: {
        tabbedRenderer: {
          watchNextTabbedResultsRenderer: {
            tabs: [
              {
                tabRenderer: {
                  title: "Up next",
                  content: {
                    musicQueueRenderer: item
                      ? {
                          content: {
                            playlistPanelRenderer: {
                              contents: [
                                wrapped
                                  ? {
                                      playlistPanelVideoWrapperRenderer: {
                                        primaryRenderer: item,
                                      },
                                    }
                                  : item,
                              ],
                            },
                          },
                        }
                      : {},
                  },
                },
              },
            ],
          },
        },
      },
    },
  };
}

const columnOf = (runs: object[]) => ({
  musicResponsiveListItemFlexColumnRenderer: { text: { runs } },
});

const songRow = (video: FakeVideo) => ({
  musicResponsiveListItemRenderer: {
    thumbnail: {
      musicThumbnailRenderer: {
        thumbnail: { thumbnails: [{ url: artwork, width: 120, height: 120 }] },
      },
    },
    flexColumns: [
      columnOf([
        {
          text: video.title,
          navigationEndpoint: {
            watchEndpoint: {
              videoId: video.id,
              ...watchConfig(video.type ?? "ATV"),
            },
          },
        },
      ]),
      columnOf([
        ...bylineRuns(video),
        { text: " • " },
        { text: video.length ?? "3:33" },
      ]),
    ],
    playlistItemData: { videoId: video.id },
  },
});

// What /search returns for songs
export function searchResponse(videos: FakeVideo[]) {
  return {
    responseContext: {},
    contents: {
      tabbedSearchResultsRenderer: {
        tabs: [
          {
            tabRenderer: {
              title: "YT Music",
              selected: true,
              content: {
                sectionListRenderer: {
                  contents: [
                    {
                      musicShelfRenderer: {
                        title: { runs: [{ text: "Songs" }] },
                        contents: videos.map(songRow),
                      },
                    },
                  ],
                },
              },
            },
          },
        ],
      },
    },
  };
}

export const json = (body: unknown, init?: ResponseInit) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });

export interface YouTubeCall {
  path: "next" | "search";
  // The video ID or the query
  value: string;
}

/**
 * Replaces global fetch with a fake YouTube and records the calls made to it.
 * Every other host answers 404, so no test reaches the network.
 */
export function mockYouTube(handlers: {
  next?: (id: string) => Response | Promise<Response>;
  search?: (query: string) => Response | Promise<Response>;
  other?: (url: URL) => Response | undefined;
}): YouTubeCall[] {
  const calls: YouTubeCall[] = [];
  globalThis.fetch = (async (
    input: string | URL | Request,
    init?: RequestInit,
  ) => {
    init?.signal?.throwIfAborted();
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (!url.hostname.endsWith("youtube.com")) {
      return handlers.other?.(url) ?? json({}, { status: 404 });
    }

    const body = JSON.parse(
      init?.body
        ? String(init.body)
        : input instanceof Request
          ? await input.clone().text()
          : "{}",
    ) as { videoId?: string; query?: string };
    if (url.pathname.endsWith("/next")) {
      calls.push({ path: "next", value: body.videoId ?? "" });
      return handlers.next?.(body.videoId ?? "") ?? json(nextResponse(null));
    }
    if (url.pathname.endsWith("/search")) {
      calls.push({ path: "search", value: body.query ?? "" });
      return handlers.search?.(body.query ?? "") ?? json(searchResponse([]));
    }
    // Session setup
    return json({ responseContext: { visitorData: "visitor" } });
  }) as typeof fetch;
  return calls;
}
