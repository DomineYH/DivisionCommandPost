import type { ko } from "@/messages/ko";

export type ScreenKey = Exclude<keyof typeof ko, "app" | "nav" | "ui" | "devUi">;

export const routes: readonly { path: string; titleKey: ScreenKey }[] = [
  { path: "/", titleKey: "home" },
  { path: "/lobby", titleKey: "lobby" },
  { path: "/army", titleKey: "army" },
  { path: "/deploy", titleKey: "deploy" },
  { path: "/battle", titleKey: "battle" },
  { path: "/result", titleKey: "result" },
  { path: "/leaderboard", titleKey: "leaderboard" },
  { path: "/replay", titleKey: "replay" },
  { path: "/units", titleKey: "units" },
  { path: "/settings", titleKey: "settings" },
];
