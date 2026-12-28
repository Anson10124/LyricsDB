package lookup

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestNormalizeISRC(t *testing.T) {
	if got := NormalizeISRC("gb-arl-06-00786"); got != "GBARL0600786" {
		t.Fatalf("got %q", got)
	}
	if got := NormalizeISRC("not-an-isrc"); got != "" {
		t.Fatalf("expected empty, got %q", got)
	}
}

func TestISRCFromTags(t *testing.T) {
	got := ISRCFromTags(map[string][]string{"ISRC": {"US-QX9-25-04224"}})
	if got != "USQX92504224" {
		t.Fatalf("got %q", got)
	}
}

func TestFindTTMLByISRC(t *testing.T) {
	var paths []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		paths = append(paths, r.URL.Path+"?"+r.URL.RawQuery)
		switch {
		case r.URL.Path == "/api/tracks" && r.URL.Query().Get("platform") == "isrc":
			_ = json.NewEncoder(w).Encode(track{ID: "11111111-1111-4111-8111-111111111111", HasLyrics: true})
		case strings.HasSuffix(r.URL.Path, "/lyrics"):
			if r.URL.Query().Get("format") != "ttml" {
				t.Errorf("expected ttml format")
			}
			_, _ = w.Write([]byte("<tt>lyrics</tt>"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	ttml, err := FindTTML(httpGet(server), Config{APIURL: server.URL + "/api"}, Query{
		Title: "Song", Artist: "Artist", DurationSec: 200, ISRC: "GB-ARL-06-00786",
	})
	if err != nil {
		t.Fatal(err)
	}
	if ttml != "<tt>lyrics</tt>" {
		t.Fatalf("got %q", ttml)
	}
	for _, path := range paths {
		if strings.Contains(path, "/lyrics/fuzzy") || strings.Contains(path, "/api/lyrics?") {
			t.Fatalf("cache-only lookup called live endpoint %s", path)
		}
	}
}

func TestFindTTMLFallsBackToSearch(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/api/tracks":
			http.Error(w, "unknown isrc", http.StatusBadRequest)
		case r.URL.Path == "/api/tracks/search":
			_ = json.NewEncoder(w).Encode([]track{
				{ID: "22222222-2222-4222-8222-222222222222", HasLyrics: true, DurationMs: 180000},
				{ID: "33333333-3333-4333-8333-333333333333", HasLyrics: true, DurationMs: 201000},
			})
		case strings.Contains(r.URL.Path, "33333333-3333-4333-8333-333333333333"):
			_, _ = w.Write([]byte("<tt>fallback</tt>"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	ttml, err := FindTTML(httpGet(server), Config{APIURL: server.URL + "/api", DurationToleranceSec: 3}, Query{
		Title: "Song", Artist: "Artist", DurationSec: 200, ISRC: "GBARL0600786",
	})
	if err != nil {
		t.Fatal(err)
	}
	if ttml != "<tt>fallback</tt>" {
		t.Fatalf("got %q", ttml)
	}
}

func TestFindTTMLMissDoesNotFetchLyrics(t *testing.T) {
	lyricsCalls := 0
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "/lyrics") {
			lyricsCalls++
		}
		switch r.URL.Path {
		case "/api/tracks":
			_ = json.NewEncoder(w).Encode(track{ID: "44444444-4444-4444-8444-444444444444", HasLyrics: false})
		case "/api/tracks/search":
			_ = json.NewEncoder(w).Encode([]track{
				{ID: "55555555-5555-4555-8555-555555555555", HasLyrics: false, DurationMs: 200000},
			})
		default:
			http.NotFound(w, r)
		}
	}))
	defer server.Close()

	ttml, err := FindTTML(httpGet(server), Config{APIURL: server.URL + "/api"}, Query{
		Title: "Unknown", Artist: "Nobody", DurationSec: 200, ISRC: "GBARL0600786",
	})
	if err != nil {
		t.Fatal(err)
	}
	if ttml != "" {
		t.Fatalf("expected miss, got %q", ttml)
	}
	if lyricsCalls != 0 {
		t.Fatalf("lyrics endpoint called %d times on a cache miss", lyricsCalls)
	}
}

func httpGet(server *httptest.Server) HTTPGet {
	return func(rawURL string) (int, []byte, error) {
		res, err := server.Client().Get(rawURL)
		if err != nil {
			return 0, nil, err
		}
		defer res.Body.Close()
		body, err := io.ReadAll(res.Body)
		if err != nil {
			return res.StatusCode, nil, err
		}
		return res.StatusCode, body, nil
	}
}
