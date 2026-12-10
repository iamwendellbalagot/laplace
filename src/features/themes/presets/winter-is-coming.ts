import type { ThemeDefinition } from "../types";

const winterDark = {
  family: "Winter is Coming",
  polarity: "dark",
  palette: {
    background: "#0b1f33",
    surface: "#0f2b45",
    foreground: "#cfe3f5",
    muted: "#5f7d99",
    border: "#1b3c5a",
    accent: "#4fc1ff",
    red: "#ff6b6b",
    orange: "#ffa64c",
    yellow: "#ffe066",
    green: "#7ee08f",
    cyan: "#50e3c2",
    blue: "#4fc1ff",
    magenta: "#c792ea",
    keyword: "#4fc1ff",
  },
} as const;

export const winterIsComingThemes: ThemeDefinition[] = [
  { id: "winter-is-coming-dark", name: "Winter is Coming Dark", ...winterDark },
  {
    id: "winter-is-coming-dark-no-italics",
    name: "Winter is Coming Dark (no italics)",
    ...winterDark,
    effects: { italics: false },
  },
  {
    id: "winter-is-coming-light",
    name: "Winter is Coming Light",
    family: "Winter is Coming",
    polarity: "light",
    palette: {
      background: "#f0f5fa",
      surface: "#ffffff",
      foreground: "#142a40",
      muted: "#5b7089",
      border: "#cfdbe7",
      accent: "#0077b6",
      red: "#c0392b",
      orange: "#c2620a",
      yellow: "#9c7a00",
      green: "#2e8b57",
      cyan: "#00838f",
      blue: "#0077b6",
      magenta: "#7b3fb8",
      keyword: "#0077b6",
    },
  },
];
