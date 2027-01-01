import type { ko } from "@/messages/ko";

export type ScreenKey = Exclude<keyof typeof ko, "app" | "nav" | "ui" | "devUi" | "account" | "map" | "deploy">;

export type Access = "public" | "signedIn";

// 새 라우트는 접근 구분을 적는다. 표에 없는 경로는 로그인 필요
export const routes: readonly { path: string; titleKey: ScreenKey; access: Access; hidden?: true }[] = [
  { path: "/", titleKey: "home", access: "public" },
  { path: "/lobby", titleKey: "lobby", access: "signedIn" },
  { path: "/army", titleKey: "army", access: "signedIn" },
  { path: "/battle", titleKey: "battle", access: "signedIn" },
  { path: "/result", titleKey: "result", access: "signedIn" },
  { path: "/leaderboard", titleKey: "leaderboard", access: "public" },
  { path: "/replay", titleKey: "replay", access: "signedIn" },
  { path: "/units", titleKey: "units", access: "public" },
  { path: "/settings", titleKey: "settings", access: "signedIn" },
  { path: "/auth/confirm", titleKey: "confirm", access: "public", hidden: true }, // 메일의 링크로만 온다
];

export const accessFor = (path: string): Access => routes.find((r) => r.path === path)?.access ?? "signedIn";
