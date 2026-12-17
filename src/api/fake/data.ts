import type {
  AiModelOption,
  BattleMap,
  Board,
  Catalog,
  Citation,
  FactionId,
  Leaderboard,
  LoadoutLine,
  MapId,
  MatchId,
  MyRecord,
  Side,
  UnitType,
  UnitTypeId,
} from "@/api/types";
import { aiPick, zone } from "@/api/core";
import { coreData } from "@/api/core/data";

// 카탈로그와 전장: 규칙 코어의 자료(데모 편제표 4진영, 전장 3곳)에서 만든다. typeId는 `${진영}-${항목}`(예: rok-reg).
// 코어가 실린 뒤(ready())에만 만들 수 있어 처음 쓸 때 만든다.
// 출처는 아직 없다(#35·M2). 도감 화면이 기대는 출처 표시 예시만 국군 보병연대 병력에 가짜로 둔다(H2).
const sample: Citation[] = [
  { grade: "A", cite: "가짜 1차 문서(화면 개발용)", page: "12" },
  { grade: "C", cite: "가짜 백과 항목(화면 개발용)", page: null },
];
let made: { catalog: Catalog; maps: BattleMap[] } | null = null;
function data() {
  if (!made) {
    made = coreData();
    Object.assign(made.catalog.unitTypes.find((t) => t.id === "rok-reg")!.stats.strength, { estimated: true, sources: sample });
  }
  return made;
}
export const catalog = () => data().catalog;
export const maps = () => data().maps;
export const mapOf = (id: MapId) => maps().find((m) => m.id === id);
export const DEFAULT_MAP = "dabu" as MapId;

export function typeOf(id: UnitTypeId): UnitType | undefined {
  return catalog().unitTypes.find((t) => t.id === id);
}
// 코어는 편제표 항목을 진영 안의 순서로 센다.
const itemsOf = (faction: FactionId) => catalog().unitTypes.filter((t) => t.faction === faction);
export const itemIndex = (faction: FactionId, id: UnitTypeId) => itemsOf(faction).findIndex((t) => t.id === id);

export function aiLoadout(faction: FactionId, credits: number): LoadoutLine[] {
  const picks = aiPick(faction, credits);
  return itemsOf(faction).flatMap((t, i) => (picks[i] ? [{ typeId: t.id, count: picks[i] }] : []));
}

// 배치 구역(진영 공통으로 놓을 수 있는 칸): 공격측 0~3행, 방어측 7행~끝, 강·바다 제외. 병과별 통행은 rooms.ts가 코어의 canPlace로 본다.
export function deployZone(mapId: MapId, side: Side): number[] {
  const { width, terrain } = mapOf(mapId)!, [r0, r1] = zone(mapId, side);
  return [...terrain.keys()].filter((i) => {
    const r = Math.floor(i / width);
    return r >= r0 && r <= r1 && terrain[i] !== "river" && terrain[i] !== "sea";
  });
}

export const CURRENT_SEASON = "2026-4";

export const aiModels: AiModelOption[] = [
  { provider: "anthropic", model: "claude-opus-5-5", label: "Claude Opus 5.5", efforts: ["low", "medium", "high", "max"] },
  { provider: "anthropic", model: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", efforts: ["low", "medium", "high", "max"] },
  { provider: "google", model: "gemini-pro", label: "Gemini Pro (가짜)", efforts: ["low", "medium", "high"] },
];

const row = (rank: number, displayName: string, points: number, w: number, d: number, l: number, mainFaction: FactionId) =>
  ({ rank, displayName, points, wins: w, draws: d, losses: l, mainFaction, ai: null });

export function leaderboard(board: Board, season = CURRENT_SEASON): Leaderboard {
  const rows =
    board === "ai_league"
      ? [
          { ...row(1, "백마고지", 31, 10, 1, 2, "rok"), ai: { provider: "anthropic" as const, model: "claude-opus-5-5", effort: "high" as const, avgCalls: 72 } },
          { ...row(2, "다부동", 22, 7, 1, 5, "kpa"), ai: { provider: "google" as const, model: "gemini-pro", effort: "medium" as const, avgCalls: 70 } },
        ]
      : [row(1, "백마고지", 34, 11, 1, 3, "rok"), row(2, "다부동", 25, 8, 1, 4, "pva"), row(3, "횡성", 19, 6, 1, 6, "ija")];
  return { board, season, rows };
}

export const myRecord: MyRecord = {
  boards: [
    { board: "pvp", season: CURRENT_SEASON, points: 7, wins: 2, draws: 1, losses: 1, rank: null },
    { board: "vs_builtin", season: CURRENT_SEASON, points: 3, wins: 1, draws: 0, losses: 0, rank: null },
  ],
  matches: [
    {
      matchId: "past-1" as MatchId,
      kind: "ranked",
      endedAt: "2026-12-01T12:00:00.000Z",
      opponentName: "다부동",
      mySide: "defender",
      myFaction: "rok",
      opponentFaction: "kpa",
      verdict: "win",
    },
  ],
};
