# Build the LyricsDB Navidrome plugin as lyricsdb.ndp
.PHONY: all pdk plugin.wasm lyricsdb.ndp test clean

NAVIDROME_VERSION := v0.64.2
PDK_DIR := .pdk/go

all: lyricsdb.ndp

pdk: $(PDK_DIR)/go.mod

$(PDK_DIR)/go.mod:
	node scripts/fetch-pdk.mjs

plugin.wasm lyricsdb.ndp: pdk $(wildcard *.go) $(wildcard lookup/*.go) go.mod manifest.json
	node scripts/build.mjs

test: pdk
	go test ./...

clean:
	rm -f plugin.wasm lyricsdb.ndp
	rm -rf dist
