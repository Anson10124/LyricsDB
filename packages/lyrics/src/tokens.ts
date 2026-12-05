// Gets an access token for a lyrics provider. `forceRefresh` asks for a new one
// after the provider refused the last. The same shape MusicResolver's getToken
// takes, so one implementation serves both.
export type LyricsTokenGetter = (
  options?: { timeout?: number },
  forceRefresh?: boolean,
) => Promise<string>;

// Where the engine gets the tokens of the providers that need one. The app
// supplies them (the API keeps them in its database); a provider without one
// is skipped.
export interface LyricsTokenProviders {
  deezer?: LyricsTokenGetter;
  musixmatch?: LyricsTokenGetter;
  appleMusic?: LyricsTokenGetter;
}
