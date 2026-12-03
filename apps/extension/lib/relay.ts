// The port between a content script and the relay page it mounted carries this
// name, so a relay page only answers the content script that made it
export function relayPortName(token: string) {
  return `lyricsdb-relay:${token}`;
}

export function newRelayToken() {
  return crypto.randomUUID();
}
