import { useEffect, useState } from "react";
import {
  DEFAULT_SERVER_URL,
  loadSettings,
  settingsItem,
  isAllowedServerUrl,
  PRONUNCIATION_SCRIPTS,
  TRANSLATION_LANGUAGES,
  watchSettings,
  type Settings,
} from "@/lib/settings";
import { SITE_NAMES, type SiteKey } from "@/lib/sites";

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1.5">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 cursor-pointer accent-white"
      />
    </label>
  );
}

// Which language a kind shows; dimmed while the kind is off
function LanguageSelect({
  value,
  options,
  onChange,
  label,
  disabled,
}: {
  value: string;
  options: ReadonlyArray<{ tag: string; label: string }>;
  onChange: (value: string) => void;
  label: string;
  disabled: boolean;
}) {
  return (
    <label className={`flex items-center justify-between gap-3 pb-1.5 pl-3 ${disabled ? "opacity-50" : ""}`}>
      <span className="text-white/70">{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="max-w-36 cursor-pointer rounded bg-white/10 px-2 py-1 ring-1 ring-white/15 disabled:cursor-default"
      >
        {options.map((option) => (
          <option key={option.tag} value={option.tag} className="bg-neutral-900">
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Popup() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [serverDraft, setServerDraft] = useState("");
  // The offset as it is being typed: "-" isn't a number yet, and a field bound to
  // the saved number would turn it into 0
  const [offsetDraft, setOffsetDraft] = useState<string | null>(null);

  useEffect(() => {
    void loadSettings().then((loaded) => {
      setSettings(loaded);
      setServerDraft(loaded.serverUrl);
    });
    return watchSettings(setSettings);
  }, []);

  if (!settings) return <div className="w-72 bg-neutral-900 p-4" />;

  const save = (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    void settingsItem.setValue(next);
  };

  const saveServer = () => {
    try {
      const url = new URL(serverDraft.trim() || DEFAULT_SERVER_URL);
      if (!isAllowedServerUrl(url)) throw new Error();
      setServerDraft(url.origin);
      save({ serverUrl: url.origin });
    } catch {
      setServerDraft(settings.serverUrl);
    }
  };

  return (
    <div className="flex w-72 flex-col gap-4 bg-neutral-900 p-4 text-sm text-white">
      <div>
        <h1 className="text-base font-semibold">LyricsDB Lyrics</h1>
        <p className="text-xs text-white/55">
          Open a site&apos;s lyrics view to see LyricsDB&apos;s word-synced lyrics there.
        </p>
      </div>

      <section>
        <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-white/50">Sites</h2>
        {(Object.keys(SITE_NAMES) as SiteKey[]).map((site) => (
          <Toggle
            key={site}
            label={SITE_NAMES[site]}
            checked={settings.sites[site]}
            onChange={(checked) => save({ sites: { ...settings.sites, [site]: checked } })}
          />
        ))}
      </section>

      <section className="flex flex-col gap-2">
        <label className="flex items-center justify-between gap-3">
          <span>Timing offset</span>
          <span className="flex items-center gap-1">
            <input
              type="number"
              step={50}
              min={-10000}
              max={10000}
              value={offsetDraft ?? String(settings.offsetMs)}
              onBlur={() => setOffsetDraft(null)}
              onChange={(event) => {
                setOffsetDraft(event.target.value);
                const value = Number(event.target.value);
                if (event.target.value && Number.isFinite(value)) {
                  save({ offsetMs: Math.max(-10_000, Math.min(10_000, value)) });
                }
              }}
              className="w-20 rounded bg-white/10 px-2 py-1 text-right ring-1 ring-white/15"
            />
            <span className="text-white/55">ms</span>
          </span>
        </label>
        <p className="text-xs text-white/45">Positive values show lyrics earlier.</p>
      </section>

      <section>
        <h2 className="mb-1 text-xs font-medium uppercase tracking-wide text-white/50">Lyrics</h2>
        <Toggle
          label="Show translation"
          checked={settings.translation}
          onChange={(checked) => save({ translation: checked })}
        />
        <LanguageSelect
          label="Language"
          value={settings.translationLang}
          options={TRANSLATION_LANGUAGES}
          onChange={(translationLang) => save({ translationLang })}
          disabled={!settings.translation}
        />
        <Toggle
          label="Show pronunciation"
          checked={settings.romanization}
          onChange={(checked) => save({ romanization: checked })}
        />
        <LanguageSelect
          label="Written in"
          value={settings.pronunciationLang}
          options={PRONUNCIATION_SCRIPTS}
          onChange={(pronunciationLang) => save({ pronunciationLang })}
          disabled={!settings.romanization}
        />
        <p className="text-xs text-white/45">
          Shown for songs that have them. A song without the chosen language shows your browser&apos;s
          language, or else the translation stored with its lyrics.
        </p>
      </section>

      <section className="flex flex-col gap-1">
        <label htmlFor="server" className="text-xs font-medium uppercase tracking-wide text-white/50">
          Server
        </label>
        <input
          id="server"
          value={serverDraft}
          onChange={(event) => setServerDraft(event.target.value)}
          onBlur={saveServer}
          onKeyDown={(event) => {
            if (event.key === "Enter") saveServer();
          }}
          placeholder={DEFAULT_SERVER_URL}
          className="rounded bg-white/10 px-2 py-1 ring-1 ring-white/15"
        />
        <p className="text-xs text-white/45">Change this only if you host LyricsDB yourself.</p>
      </section>
    </div>
  );
}
