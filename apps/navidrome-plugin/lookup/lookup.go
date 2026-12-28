package lookup

import (
	"encoding/json"
	"fmt"
	"math"
	"net/url"
	"strings"
)

const (
	DefaultAPIURL               = "https://lyricsdb.kollod.dev/api"
	DefaultDurationToleranceSec = 3
	searchLimit                 = 20
)

// HTTPGet fetches a URL and returns the status code and body.
type HTTPGet func(rawURL string) (status int, body []byte, err error)

// Config is the plugin's LyricsDB lookup settings.
type Config struct {
	APIURL               string
	DurationToleranceSec float64
}

// Query is the library track the plugin is looking up.
type Query struct {
	Title       string
	Artist      string
	DurationSec float64
	ISRC        string
}

type track struct {
	ID         string   `json:"id"`
	Title      string   `json:"title"`
	Artists    []string `json:"artists"`
	DurationMs int      `json:"durationMs"`
	HasLyrics  bool     `json:"hasLyrics"`
	ISRC       string   `json:"isrc"`
}

func (c Config) apiURL() string {
	base := strings.TrimRight(strings.TrimSpace(c.APIURL), "/")
	if base == "" {
		return DefaultAPIURL
	}
	return base
}

func (c Config) durationTolerance() float64 {
	if c.DurationToleranceSec < 0 {
		return DefaultDurationToleranceSec
	}
	if c.DurationToleranceSec == 0 {
		return DefaultDurationToleranceSec
	}
	return c.DurationToleranceSec
}

// FindTTML returns stored TTML for a library track, or empty text on a miss.
// Lookups are cache-only: ISRC and search hit stored tracks, and lyrics are
// fetched by ID only after hasLyrics is true.
func FindTTML(get HTTPGet, cfg Config, q Query) (string, error) {
	if get == nil {
		return "", fmt.Errorf("http client is required")
	}

	if isrc := NormalizeISRC(q.ISRC); isrc != "" {
		ttml, err := lookupByISRC(get, cfg, isrc)
		if err != nil {
			return "", err
		}
		if ttml != "" {
			return ttml, nil
		}
	}

	return lookupBySearch(get, cfg, q)
}

func lookupByISRC(get HTTPGet, cfg Config, isrc string) (string, error) {
	endpoint := cfg.apiURL() + "/tracks?platform=isrc&id=" + url.QueryEscape(isrc)
	status, body, err := get(endpoint)
	if err != nil {
		return "", err
	}
	if status == 400 || status == 404 {
		return "", nil
	}
	if status != 200 {
		return "", fmt.Errorf("ISRC lookup failed: HTTP %d", status)
	}

	var found track
	if err := json.Unmarshal(body, &found); err != nil {
		return "", fmt.Errorf("ISRC lookup returned invalid JSON: %w", err)
	}
	if !found.HasLyrics || found.ID == "" {
		return "", nil
	}
	return fetchTTML(get, cfg, found.ID)
}

func lookupBySearch(get HTTPGet, cfg Config, q Query) (string, error) {
	query := strings.TrimSpace(strings.Join([]string{cleanArtist(q.Artist), strings.TrimSpace(q.Title)}, " "))
	if query == "" {
		return "", nil
	}

	endpoint := fmt.Sprintf("%s/tracks/search?q=%s&limit=%d", cfg.apiURL(), url.QueryEscape(query), searchLimit)
	status, body, err := get(endpoint)
	if err != nil {
		return "", err
	}
	if status == 400 || status == 404 {
		return "", nil
	}
	if status != 200 {
		return "", fmt.Errorf("track search failed: HTTP %d", status)
	}

	var results []track
	if err := json.Unmarshal(body, &results); err != nil {
		return "", fmt.Errorf("track search returned invalid JSON: %w", err)
	}

	picked := pickSearchMatch(results, q.DurationSec, cfg.durationTolerance())
	if picked == nil {
		return "", nil
	}
	return fetchTTML(get, cfg, picked.ID)
}

func fetchTTML(get HTTPGet, cfg Config, id string) (string, error) {
	endpoint := cfg.apiURL() + "/tracks/" + url.PathEscape(id) + "/lyrics?format=ttml"
	status, body, err := get(endpoint)
	if err != nil {
		return "", err
	}
	if status == 400 || status == 404 {
		return "", nil
	}
	if status != 200 {
		return "", fmt.Errorf("lyrics fetch failed: HTTP %d", status)
	}
	text := strings.TrimSpace(string(body))
	if text == "" {
		return "", nil
	}
	return text, nil
}

func pickSearchMatch(results []track, durationSec, toleranceSec float64) *track {
	var withLyrics []track
	for _, result := range results {
		if result.HasLyrics && result.ID != "" {
			withLyrics = append(withLyrics, result)
		}
	}
	if len(withLyrics) == 0 {
		return nil
	}
	if durationSec <= 0 {
		return &withLyrics[0]
	}

	bestIndex := -1
	bestDelta := math.MaxFloat64
	for i, result := range withLyrics {
		if result.DurationMs <= 0 {
			continue
		}
		delta := math.Abs(float64(result.DurationMs)/1000 - durationSec)
		if delta <= toleranceSec && delta < bestDelta {
			bestDelta = delta
			bestIndex = i
		}
	}
	if bestIndex < 0 {
		return nil
	}
	return &withLyrics[bestIndex]
}

func cleanArtist(artist string) string {
	cleaned := strings.ReplaceAll(artist, " • ", " ")
	cleaned = strings.ReplaceAll(cleaned, "·", " ")
	return strings.Join(strings.Fields(cleaned), " ")
}
