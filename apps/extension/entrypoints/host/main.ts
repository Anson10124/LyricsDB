// The extension page the content script mounts on a music site. It frames the
// LyricsDB embed and relays messages: the content script talks to it over a
// runtime port the site's own scripts can't reach, and it talks to the embed
// with postMessage. Being an extension page, it isn't blocked by the site's CSP.
import { browser } from "wxt/browser";
import {
  embedMsg,
  hostMsg,
  parseEmbedMessage,
  parseHostMessage,
  type HostMessage,
} from "@repo/embed-protocol";
import { embedConfig, loadSettings, serverOrigin } from "@/lib/settings";
import { relayPortName } from "@/lib/relay";

const token = location.hash.slice(1);

let frame: HTMLIFrameElement | null = null;
let origin: string | null = null;
let embedReady = false;
let port: Browser.runtime.Port | null = null;

// The latest of each kind, replayed whenever the embed (re)loads
const latest = new Map<HostMessage["type"], HostMessage>();

function postToEmbed(message: HostMessage) {
  if (frame && origin) frame.contentWindow?.postMessage(message, origin);
}

function toEmbed(message: HostMessage) {
  if (message.type === "clear") latest.delete("track");
  if (message.type === "track") latest.delete("clear");
  latest.set(message.type, message);
  if (embedReady) postToEmbed(message);
}

// Registered straight away: the content script connects as soon as this page
// has loaded, which can be before the settings below are read
browser.runtime.onConnect.addListener((incoming) => {
  // Every relay page in the browser hears every connection; only take ours
  if (!token || incoming.name !== relayPortName(token)) return;
  port?.disconnect();
  port = incoming;
  incoming.onMessage.addListener((data: unknown) => {
    const message = parseHostMessage(data);
    if (message) toEmbed(message);
  });
  incoming.onDisconnect.addListener(() => {
    if (port === incoming) port = null;
  });
  if (embedReady) incoming.postMessage(embedMsg({ type: "ready" }));
});

window.addEventListener("message", (event) => {
  if (!frame || event.source !== frame.contentWindow || event.origin !== origin) {
    return;
  }
  const message = parseEmbedMessage(event.data);
  if (!message) return;
  if (message.type === "ready") {
    embedReady = true;
    // Config first, then the song, then where it is
    for (const type of ["config", "clear", "track", "time"] as const) {
      const pending = latest.get(type);
      if (pending) postToEmbed(pending);
    }
  }
  port?.postMessage(message);
});

async function start() {
  const settings = await loadSettings();
  origin = serverOrigin(settings);
  // Settings from the content script may already be waiting; these are defaults
  if (!latest.has("config")) {
    latest.set("config", hostMsg(embedConfig(settings)));
  }

  frame = document.createElement("iframe");
  frame.title = "LyricsDB lyrics";
  const src = new URL("/embed", origin);
  // In the URL too, so the first paint is already transparent
  src.searchParams.set("bg", "transparent");
  // So the server can count the extension's requests apart from the website's
  src.searchParams.set("client", `extension/${browser.runtime.getManifest().version}`);
  frame.src = src.toString();
  document.body.append(frame);
}

void start();
