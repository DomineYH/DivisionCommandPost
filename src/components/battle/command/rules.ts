import type { AiLog, MatchKind, SideCommandSetup, UnitId } from "@/api";
import { ko } from "@/messages/ko";

const t = ko.battle.window;

export type Mode = SideCommandSetup["mode"];
export type ModeRule = { ok: true } | { ok: false; reason: string };
export type LogFilter = "all" | "external" | "fallback" | "selected";

const ok = { ok: true } as const;
const no = (reason: string): ModeRule => ({ ok: false, reason });

// 전투 중 지휘 방식 허용 표(#31 편성 화면과 같은 규칙, AI-8·AA-1·AA-2). 리그전은 편성 때 정한 설정 그대로다
export function allowedModes(kind: MatchKind): Record<Mode, ModeRule> {
  if (kind === "ranked") return { manual: ok, builtin: ok, external: no(t.rankedNoExternal) };
  if (kind === "practice") return { manual: no(t.practiceAiOnly), builtin: no(t.practiceAiOnly), external: ok };
  if (kind === "league") return { manual: no(t.leagueFixed), builtin: no(t.leagueFixed), external: no(t.leagueFixed) };
  return { manual: ok, builtin: ok, external: ok };
}

type Entry = AiLog["entries"][number];
const KEEP: Record<LogFilter, (e: Entry, selection: UnitId[]) => boolean> = {
  all: () => true,
  external: (e) => e.commander === "external",
  fallback: (e) => e.commander === "builtin_fallback",
  selected: (e, selection) => selection.includes(e.unitId),
};

export const filterLog = (entries: Entry[], filter: LogFilter, selection: UnitId[]) => entries.filter((e) => KEEP[filter](e, selection));
