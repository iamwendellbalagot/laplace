/** Blends two `#rrggbb` colors. `weight` 0 keeps `from`, 1 returns `to`. */
export function mix(from: string, to: string, weight: number): string {
  const start = channels(from);
  const end = channels(to);
  return `#${start
    .map((value, i) =>
      Math.round(value + (end[i] - value) * weight)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

function channels(hex: string): number[] {
  const digits = hex.slice(1);
  return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16));
}
