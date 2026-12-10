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

// 글자색/배경색으로 함께 쓰는 쌍. large는 큰 글자(18.66px 굵게 또는 24px 이상)에만 쓰는 쌍.
export const textPairs: readonly { fg: ColorToken; bg: ColorToken; large?: true }[] = [
  ...(["ink", "dim", "accent", "sideBlue", "sideRed", "success", "warning", "danger"] as const).flatMap((fg) =>
    (["bg", "bar", "panel"] as const).map((bg) => ({ fg, bg })),
  ),
  { fg: "ink", bg: "panel2" },
  { fg: "dim", bg: "panel2" },
  { fg: "accent", bg: "panel2" },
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
