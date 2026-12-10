import type {
  AiModelOption,
  BattleMap,
  Board,
  Catalog,
  Citation,
  Faction,
  FactionId,
  Leaderboard,
  MapId,
  MatchId,
  MyRecord,
  Side,
  Stat,
  Terrain,
  UnitType,
  UnitTypeId,
} from "@/api/types";
import { aiPick, MAPS, NATIONS, SCENARIOS, zone, type EngineMap, type MapId as EngineMapId, type UnitItem } from "@/engine";

// 카탈로그와 전장: 규칙 엔진의 자료(데모 편제표 4진영, 전장 3곳)에서 만든다. typeId는 `${진영}-${항목}`(예: rok-reg).
// 출처는 아직 없다(#35·M2). 도감 화면이 기대는 출처 표시 예시만 국군 보병연대 병력에 가짜로 둔다(H2).
const stat = <T = number>(value: T, sources: Citation[] = [], estimated = false): Stat<T> => ({ value, estimated, sources });

const NAMES: Record<FactionId, string> = { rok: "국군", kpa: "북한군", pva: "중국군", ija: "일본군" };
const FIDS: FactionId[] = ["rok", "kpa", "pva", "ija"];
const factions: Faction[] = FIDS.map((id) => ({ id, name: NAMES[id], era: NATIONS[id].era, description: NATIONS[id].blurb }));

const MOBILITY: Record<UnitItem["mv"], string> = { foot: "도보", truck: "차량", horse: "마필", track: "궤도" };
const sample: Citation[] = [
  { grade: "A", cite: "가짜 1차 문서(화면 개발용)", page: "12" },
  { grade: "C", cite: "가짜 백과 항목(화면 개발용)", page: null },
];

function unitType(faction: FactionId, it: UnitItem): UnitType {
  const cited = faction === "rok" && it.id === "reg";
  return {
    id: `${faction}-${it.id}` as UnitTypeId,
    faction,
    name: it.n,
    branch: it.t,
    size: it.sz,
    organization: it.cnt > 1 ? `${it.un} ${it.cnt}개` : it.un,
    description: it.d,
    cost: it.cost,
    cap: it.max,
    units: it.cnt,
    stats: {
      strength: cited ? stat(it.men, sample, true) : stat(it.men),
      softAttack: stat(it.sa),
      hardAttack: stat(it.ha),
      defense: stat(it.df),
      mobility: stat(MOBILITY[it.mv]),
      detection: stat(it.spot),
      range: stat(it.rng),
      ammo: it.ammo > 0 ? stat(it.ammo) : null,
    },
  };
}

// 편성 한 줄 → 엔진 편제표 항목. 리그전 표준 편성은 데모 내장 AI의 편성(크레딧 100)이다.
const lines = (faction: FactionId, picks: Record<string, number>) =>
  NATIONS[faction].items.filter((it) => picks[it.id]).map((it) => ({ typeId: `${faction}-${it.id}` as UnitTypeId, count: picks[it.id] }));
export const catalog: Catalog = {
  factions,
  unitTypes: FIDS.flatMap((f) => NATIONS[f].items.map((it) => unitType(f, it))),
  standardLoadouts: FIDS.map((f) => ({ faction: f, units: lines(f, aiPick(f, 100)) })),
};
export const aiLoadout = (faction: FactionId, credits: number) => lines(faction, aiPick(faction, credits));

export function typeOf(id: UnitTypeId): UnitType | undefined {
  return catalog.unitTypes.find((t) => t.id === id);
}
// typeId → 엔진 편제표 항목 id. 진영이 다르면 null.
export function itemKey(faction: FactionId, id: UnitTypeId): string | null {
  const t = typeOf(id);
  return t && t.faction === faction ? id.slice(faction.length + 1) : null;
}

const TERRAIN: Terrain[] = ["plain", "hill", "mountain", "river", "sea"];
const indices = (m: EngineMap, pred: (i: number) => boolean) => Array.from({ length: m.n }, (_, i) => i).filter(pred);
function battleMap(m: EngineMap): BattleMap {
  return {
    id: m.id as MapId,
    name: m.name,
    subtitle: m.sub,
    width: m.cols,
    height: m.rows,
    terrain: Array.from(m.terA, (c) => TERRAIN[c]),
    elevation: Array.from(m.elA),
    roads: indices(m, (i) => m.rdA[i] > 0),
    towns: indices(m, (i) => m.townA[i] > 0),
    streams: indices(m, (i) => m.stA[i] > 0),
    objectives: m.objs.map((o, i) => ({ id: `obj${i + 1}`, name: o.n, hex: { q: o.q, r: o.r }, points: o.vp })),
    history: SCENARIOS[m.id].hist,
  };
}
export const maps: BattleMap[] = Object.values(MAPS).map(battleMap);
export const mapOf = (id: MapId) => maps.find((m) => m.id === id);
export const DEFAULT_MAP = "dabu" as MapId;
export const engineMap = (id: MapId) => MAPS[id as EngineMapId];

// 배치 구역(진영 공통으로 놓을 수 있는 칸): 공격측 0~3행, 방어측 7행~끝, 강·바다 제외. 병과별 통행은 rooms.ts가 엔진 canPlace로 본다.
export function deployZone(mapId: MapId, side: Side): number[] {
  const m = engineMap(mapId), [r0, r1] = zone(m, side);
  return indices(m, (i) => { const r = Math.floor(i / m.cols); return r >= r0 && r <= r1 && m.terA[i] < 3; });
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
