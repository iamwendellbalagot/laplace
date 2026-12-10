export interface FontDefinition {
  id: string;
  name: string;
  /** CSS font-family stack applied to the app shell and code surfaces. */
  cssFamily: string;
  source: "bundled" | "system";
}

const FALLBACK = "monospace";

export const FONTS: readonly FontDefinition[] = [
  {
    id: "jetbrains-mono",
    name: "JetBrains Mono",
    cssFamily: `"JetBrains Mono", "SFMono-Regular", Consolas, ${FALLBACK}`,
    source: "bundled",
  },
  {
    id: "fira-code",
    name: "Fira Code",
    cssFamily: `"Fira Code", ${FALLBACK}`,
    source: "bundled",
  },
  {
    id: "ibm-plex-mono",
    name: "IBM Plex Mono",
    cssFamily: `"IBM Plex Mono", ${FALLBACK}`,
    source: "bundled",
  },
  {
    id: "geist-mono",
    name: "Geist Mono",
    cssFamily: `"Geist Mono", ${FALLBACK}`,
    source: "bundled",
  },
  {
    id: "source-code-pro",
    name: "Source Code Pro",
    cssFamily: `"Source Code Pro", ${FALLBACK}`,
    source: "bundled",
  },
  {
    id: "cascadia-mono",
    name: "Cascadia Mono",
    cssFamily: `"Cascadia Mono", Consolas, ${FALLBACK}`,
    source: "bundled",
  },
  {
    id: "roboto-mono",
    name: "Roboto Mono",
    cssFamily: `"Roboto Mono", ${FALLBACK}`,
    source: "bundled",
  },
  {
    id: "inconsolata",
    name: "Inconsolata",
    cssFamily: `"Inconsolata", ${FALLBACK}`,
    source: "bundled",
  },
  {
    id: "sf-mono",
    name: "SF Mono",
    cssFamily: `"SF Mono", ui-monospace, Menlo, Monaco, ${FALLBACK}`,
    source: "system",
  },
];

const BY_ID = new Map(FONTS.map((font) => [font.id, font]));
export const DEFAULT_FONT: FontDefinition = FONTS[0];

/** Unknown or missing ids fall back to the bundled JetBrains Mono. */
export function resolveFont(fontId?: string): FontDefinition {
  return BY_ID.get(fontId ?? "") ?? DEFAULT_FONT;
}
