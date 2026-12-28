// LyricsDB plugin for Navidrome. Looks up stored lyrics and returns TTML.
//
// Build with:
//
//	tinygo build -o plugin.wasm -target wasip1 -buildmode=c-shared .
//
// Install by copying lyricsdb.ndp to the Navidrome plugins folder.
package main

import (
	"fmt"
	"strings"

	"github.com/Anson10124/LyricsDB/apps/navidrome-plugin/lookup"
	"github.com/navidrome/navidrome/plugins/pdk/go/host"
	"github.com/navidrome/navidrome/plugins/pdk/go/lyrics"
	"github.com/navidrome/navidrome/plugins/pdk/go/pdk"
	"github.com/navidrome/navidrome/plugins/pdk/go/types"
)

const pluginVersion = "0.1.0"

type lyricsDBPlugin struct{}

func init() {
	lyrics.Register(&lyricsDBPlugin{})
}

func (*lyricsDBPlugin) GetLyrics(req lyrics.GetLyricsRequest) (lyrics.GetLyricsResponse, error) {
	cfg := pluginConfig()
	query := lookup.Query{
		Title:       req.Track.Title,
		Artist:      req.Track.Artist,
		DurationSec: float64(req.Track.Duration),
		ISRC:        trackISRC(req.Track),
	}

	ttml, err := lookup.FindTTML(httpGet, cfg, query)
	if err != nil {
		pdk.Log(pdk.LogWarn, fmt.Sprintf("LyricsDB lookup failed for %s - %s: %v", req.Track.Artist, req.Track.Title, err))
		return lyrics.GetLyricsResponse{}, err
	}
	if ttml == "" {
		return lyrics.GetLyricsResponse{Lyrics: []lyrics.LyricsText{}}, nil
	}
	return lyrics.GetLyricsResponse{
		Lyrics: []lyrics.LyricsText{{Text: ttml}},
	}, nil
}

func pluginConfig() lookup.Config {
	cfg := lookup.Config{
		APIURL:               lookup.DefaultAPIURL,
		DurationToleranceSec: lookup.DefaultDurationToleranceSec,
	}
	if value, ok := host.ConfigGet("api_url"); ok && strings.TrimSpace(value) != "" {
		cfg.APIURL = strings.TrimSpace(value)
	}
	if value, ok := host.ConfigGetInt("duration_tolerance_sec"); ok && value > 0 {
		cfg.DurationToleranceSec = float64(value)
	}
	return cfg
}

func trackISRC(track lyrics.TrackInfo) string {
	if track.ID == "" {
		return ""
	}
	matches, err := host.MatcherMatchSongs([]types.SongRef{{ID: track.ID, Name: track.Title}}, host.MatchOptions{})
	if err != nil {
		pdk.Log(pdk.LogDebug, fmt.Sprintf("ISRC matcher failed: %v", err))
		return ""
	}
	if len(matches) == 0 || matches[0] == nil {
		return ""
	}
	return lookup.ISRCFromTags(matches[0].Tags)
}

func httpGet(rawURL string) (int, []byte, error) {
	resp, err := host.HTTPSend(host.HTTPRequest{
		Method: "GET",
		URL:    rawURL,
		Headers: map[string]string{
			"Accept":     "application/json, application/ttml+xml, text/plain",
			"User-Agent": "LyricsDB-Navidrome-Plugin/" + pluginVersion,
		},
		TimeoutMs: 10000,
	})
	if err != nil {
		return 0, nil, err
	}
	if resp == nil {
		return 0, nil, fmt.Errorf("empty HTTP response")
	}
	return int(resp.StatusCode), resp.Body, nil
}

func main() {}
