import type { ReactNode } from "react";
import type { FileIconStyle, ProjectEntryKind } from "../../services/contracts";

export const FILE_ICON_STYLES: ReadonlyArray<{
  id: FileIconStyle;
  label: string;
}> = [
  { id: "mono", label: "Mono outline" },
  { id: "minimal", label: "Minimal" },
  { id: "color", label: "Color type" },
  { id: "pixel", label: "Pixel console" },
  { id: "badge", label: "Badge" },
];

export function resolveFileIconStyle(value?: string): FileIconStyle {
  return FILE_ICON_STYLES.find((style) => style.id === value)?.id ?? "mono";
}

export type FileIconCategory =
  | "folder"
  | "symlink"
  | "test"
  | "lock"
  | "config"
  | "shell"
  | "code"
  | "style"
  | "data"
  | "doc"
  | "image"
  | "file";

const BY_EXTENSION: Record<string, FileIconCategory> = {
  ts: "code",
  tsx: "code",
  js: "code",
  jsx: "code",
  mjs: "code",
  cjs: "code",
  rs: "code",
  py: "code",
  go: "code",
  java: "code",
  kt: "code",
  swift: "code",
  c: "code",
  h: "code",
  cc: "code",
  cpp: "code",
  hpp: "code",
  cs: "code",
  rb: "code",
  php: "code",
  lua: "code",
  vue: "code",
  svelte: "code",
  sh: "shell",
  bash: "shell",
  zsh: "shell",
  fish: "shell",
  json: "data",
  csv: "data",
  xml: "data",
  sql: "data",
  toml: "config",
  yaml: "config",
  yml: "config",
  ini: "config",
  conf: "config",
  cfg: "config",
  md: "doc",
  mdx: "doc",
  txt: "doc",
  rst: "doc",
  adoc: "doc",
  css: "style",
  scss: "style",
  sass: "style",
  less: "style",
  html: "style",
  htm: "style",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  svg: "image",
  webp: "image",
  ico: "image",
  bmp: "image",
};

const CONFIG_NAMES = new Set(["dockerfile", "makefile", "justfile"]);

export function classifyFileIcon(
  name: string,
  kind: ProjectEntryKind,
): FileIconCategory {
  if (kind === "directory") return "folder";
  if (kind === "symlink") return "symlink";
  const lower = name.toLowerCase();
  if (/\.(test|spec)\.[^.]+$/.test(lower)) return "test";
  if (lower.endsWith(".lock") || /-lock\.(json|yaml)$/.test(lower)) {
    return "lock";
  }
  if (lower.startsWith(".") || CONFIG_NAMES.has(lower)) return "config";
  const dot = lower.lastIndexOf(".");
  return BY_EXTENSION[dot > 0 ? lower.slice(dot + 1) : ""] ?? "file";
}

/** Up to three characters of the extension (or the name when there is none). */
export function fileIconBadge(name: string, kind: ProjectEntryKind): string {
  if (kind === "directory") return "DIR";
  if (kind === "symlink") return "LNK";
  const stem = name.replace(/^\./, "");
  const dot = stem.lastIndexOf(".");
  return (dot > 0 ? stem.slice(dot + 1) : stem).slice(0, 3).toUpperCase();
}

const TONE: Record<FileIconCategory, string> = {
  folder: "--brass",
  symlink: "--muted",
  test: "--green",
  lock: "--red",
  config: "--muted",
  shell: "--green",
  code: "--cyan",
  style: "--magenta",
  data: "--amber",
  doc: "--text-secondary",
  image: "--blue",
  file: "--text-secondary",
};

const GLYPHS: Record<FileIconCategory | "folder-open", ReactNode> = {
  folder: <path d="M1.5 4h4l1.5 1.5h7v7h-12.5z" />,
  "folder-open": (
    <>
      <path d="M1.5 4h4l1.5 1.5h7V7" />
      <path d="M1.5 4v8.5M1.5 12.5L3.5 7h11l-2 5.5z" />
    </>
  ),
  symlink: <path d="M9 2.5h4.5V7M13.5 2.5L7.5 8.5M6 4H2.5v9.5H12V10" />,
  test: (
    <>
      <path d="M4 1.5h5l3.5 3.5v9.5H4z" />
      <path d="M6 9.5l1.5 1.5 3-3.5" />
    </>
  ),
  lock: (
    <>
      <rect x="3" y="7" width="10" height="7" rx="1" />
      <path d="M5 7V5a3 3 0 0 1 6 0v2" />
    </>
  ),
  config: (
    <>
      <path d="M2 4.5h12M2 8h12M2 11.5h12" />
      <circle cx="5" cy="4.5" r="1.5" />
      <circle cx="10.5" cy="8" r="1.5" />
      <circle cx="6" cy="11.5" r="1.5" />
    </>
  ),
  shell: <path d="M2.5 4.5L6 8l-3.5 3.5M7.5 12h6" />,
  code: <path d="M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5" />,
  style: <path d="M6 2l-1.5 12M11.5 2L10 14M2.5 5.5h11M2 10.5h11" />,
  data: (
    <path d="M5 2.5C3.5 2.5 3.5 4 3.5 5.5S2.5 7.5 2 8s1.5.5 1.5 2.5S3.5 13.5 5 13.5M11 2.5c1.5 0 1.5 1.5 1.5 3S13.5 7.5 14 8s-1.5.5-1.5 2.5S12.5 13.5 11 13.5" />
  ),
  doc: (
    <>
      <path d="M4 1.5h5l3.5 3.5v9.5H4z" />
      <path d="M6.5 8.5h4M6.5 11h4" />
    </>
  ),
  image: (
    <>
      <rect x="1.5" y="2.5" width="13" height="11" rx="1" />
      <path d="M2 12l4-4 3 3 2-2 3 3" />
      <circle cx="5.5" cy="6" r="1" />
    </>
  ),
  file: <path d="M4 1.5h5l3.5 3.5v9.5H4z" />,
};

export function FileEntryIcon({
  iconStyle,
  kind,
  name,
  expanded = false,
}: {
  iconStyle: FileIconStyle;
  kind: ProjectEntryKind;
  name: string;
  expanded?: boolean;
}) {
  if (iconStyle === "minimal") {
    const glyph =
      kind === "directory"
        ? expanded
          ? "▾"
          : "▸"
        : kind === "symlink"
          ? "↗"
          : "·";
    return <span aria-hidden="true">{glyph}</span>;
  }

  const category = classifyFileIcon(name, kind);
  const color =
    iconStyle === "color" ? { color: `var(${TONE[category]})` } : undefined;

  if (iconStyle === "badge") {
    return (
      <span className="explorer-icon-badge" aria-hidden="true" style={color}>
        {fileIconBadge(name, kind)}
      </span>
    );
  }

  const pixel = iconStyle === "pixel";
  return (
    <svg
      className="explorer-icon-glyph"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={pixel ? 2 : 1.25}
      strokeLinecap={pixel ? "square" : "round"}
      strokeLinejoin={pixel ? "miter" : "round"}
      shapeRendering={pixel ? "crispEdges" : undefined}
      aria-hidden="true"
      focusable="false"
      style={color}
    >
      {GLYPHS[category === "folder" && expanded ? "folder-open" : category]}
    </svg>
  );
}
