"use client";

import { ChevronDown } from "lucide-react";
import type { AnnotationField } from "@repo/lyrics/editor";
import { ANNOTATION_LABELS } from "@/components/track/lyrics-editor/annotation-labels";
import { layerEnglishName, layerLanguageLabel, type LayerKind } from "@/lib/lyric-layers";
import { cn } from "@/lib/utils";

export const kindOf = (field: AnnotationField): LayerKind =>
  field === "romaji" ? "pronunciation" : "translation";

// Languages offered to start a translation in
const COMMON_TRANSLATIONS = [
  "en", "zh-Hans", "zh-Hant", "ja", "ko", "es", "fr", "de", "pt", "it", "ru", "vi", "th", "id",
];
// Scripts offered to start a pronunciation in, for the song's language
const PRONUNCIATION_SCRIPTS = ["Latn", "Kana", "Hira", "Hang"];

function optionLabel(field: AnnotationField, lang: string): string {
  const kind = kindOf(field);
  const label = layerLanguageLabel({ kind, lang });
  if (kind === "pronunciation") return label;
  const english = layerEnglishName({ lang });
  return english && english !== label ? `${label} (${english})` : label;
}

// The language an annotation column shows and edits: the text stored with
// the lyrics, another language the track has, or a new one
export function LayerColumnSelect({
  field,
  value,
  languages,
  songLanguage,
  onChange,
  className,
}: {
  field: AnnotationField;
  // null: the text stored with the lyrics
  value: string | null;
  // The track's other languages of this kind, and ones added while editing
  languages: readonly string[];
  // The song's own language, for new pronunciations ("ja" offers "ja-Latn")
  songLanguage: string | null;
  onChange: (lang: string | null) => void;
  className?: string;
}) {
  const label = ANNOTATION_LABELS[field];
  const kind = kindOf(field);
  const known = new Set(languages);
  const addable = (
    kind === "translation"
      ? COMMON_TRANSLATIONS
      : songLanguage
        ? PRONUNCIATION_SCRIPTS.map((script) => `${songLanguage}-${script}`)
        : []
  ).filter((lang) => !known.has(lang));

  return (
    <span className={cn("relative inline-flex min-w-0 items-center", className)}>
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value || null)}
        aria-label={`${label} language`}
        className="-my-1 h-6 min-w-0 cursor-pointer appearance-none truncate rounded-full bg-transparent py-0 pr-5 pl-1.5 text-xs font-semibold text-white/70 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-white/30 [&>*]:bg-neutral-900 [&_option]:bg-neutral-900"
      >
        <option value="">{label}: as stored</option>
        {languages.length > 0 && (
          <optgroup label="Languages">
            {languages.map((lang) => (
              <option key={lang} value={lang}>
                {label}: {optionLabel(field, lang)}
              </option>
            ))}
          </optgroup>
        )}
        {addable.length > 0 && (
          <optgroup label="Add a language">
            {addable.map((lang) => (
              <option key={lang} value={lang}>
                + {optionLabel(field, lang)}
              </option>
            ))}
          </optgroup>
        )}
      </select>
      <ChevronDown className="pointer-events-none absolute right-1.5 size-3 text-white/50" />
    </span>
  );
}
