// 색 토큰의 원천. app/globals.css의 --color-* 값과 같아야 한다(tokens.test.ts가 확인).
export const colors = {
  bg: "#1d2119",
  bar: "#14170f",
  panel: "#272c22",
  panel2: "#30362a",
  line: "#454d3b",
  ink: "#e8e4d4",
  dim: "#a8a691",
  accent: "#d6b25e",
  onAccent: "#1d2119",
  sideBlue: "#77a3d6",
  sideRed: "#da7b6a",
  success: "#8fbf6a",
  successBg: "#2a3a22",
  successInk: "#cfe8b6",
  warning: "#f0c674",
  warningBg: "#3a3220",
  danger: "#da7b6a",
  dangerBg: "#4d3a2f",
  dangerInk: "#efcfbc",
  tag: "#3a4231",
  tagInk: "#cfd8b6",
  gradeA: "#4d6b35",
  gradeB: "#6b5a2c",
  gradeC: "#6b3a2c",
  mapBg: "#14170f",
  mapGrid: "#2a2f24",
} as const;

export type ColorToken = keyof typeof colors;

type Pair = { fg: ColorToken; bg: ColorToken };

// 글자색 토큰과 바탕 토큰. 두 목록의 모든 조합이 AA(4.5:1) 이상이어야 한다, forbiddenPairs만 빼고.
export const textColors = ["ink", "dim", "accent", "sideBlue", "sideRed", "success", "warning", "danger"] as const;
export const surfaces = ["bg", "bar", "panel", "panel2"] as const;

// AA 미달이라 글자로 쓰지 않는 조합. /dev/ui에 표시한다.
export const forbiddenPairs: readonly Pair[] = [
  { fg: "sideRed", bg: "panel2" },
  { fg: "danger", bg: "panel2" },
];

// 위 조합 밖에서 함께 쓰는 쌍(배지·버튼 등).
export const textPairs: readonly Pair[] = [
  { fg: "onAccent", bg: "accent" },
  { fg: "onAccent", bg: "danger" },
  { fg: "successInk", bg: "successBg" },
  { fg: "warning", bg: "warningBg" },
  { fg: "dangerInk", bg: "dangerBg" },
  { fg: "tagInk", bg: "tag" },
  { fg: "ink", bg: "gradeA" },
  { fg: "ink", bg: "gradeB" },
  { fg: "ink", bg: "gradeC" },
];
