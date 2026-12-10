import type {
  AiModelOption,
  BattleMap,
  Board,
  Branch,
  Catalog,
  Citation,
  Faction,
  FactionId,
  Leaderboard,
  MapId,
  MatchId,
  MyRecord,
  Stat,
  UnitType,
  UnitTypeId,
} from "@/api/types";

// 가짜 카탈로그와 전장. 값은 화면 개발용 자리 채움이다. 실제 수치와 출처는 #35·M2에서 들어온다.
const stat = <T = number>(value: T, sources: Citation[] = [], estimated = false): Stat<T> => ({ value, estimated, sources });

const factions: Faction[] = [
  { id: "rok", name: "국군", era: "1950년 6월", description: "6·25전쟁 초기의 대한민국 육군 보병사단." },
  { id: "kpa", name: "북한군", era: "1950년 6월", description: "개전 당시의 조선인민군 보병사단." },
  { id: "pva", name: "중국군", era: "1950년 11월", description: "참전 초기의 중국인민지원군 보병사단." },
  { id: "ija", name: "일본군", era: "1942년", description: "1940년대 일본 육군 보병사단." },
];

type Spec = { key: string; name: string; branch: Branch; size: string; men: number; sa: number; ha: number; df: number; mv: string; spot: number; rng: number; ammo: number | null; cost: number; cap: number };
const specs: Spec[] = [
  { key: "hq", name: "사단 본부", branch: "hq", size: "XX", men: 600, sa: 1, ha: 0, df: 2, mv: "도보", spot: 4, rng: 0, ammo: null, cost: 0, cap: 1 },
  { key: "inf", name: "보병대대", branch: "inf", size: "II", men: 2400, sa: 6, ha: 1, df: 6, mv: "도보", spot: 4, rng: 0, ammo: null, cost: 10, cap: 6 },
  { key: "rec", name: "수색중대", branch: "rec", size: "I", men: 600, sa: 3, ha: 0, df: 2, mv: "도보", spot: 6, rng: 0, ammo: null, cost: 6, cap: 2 },
  { key: "art", name: "포병대대", branch: "art", size: "II", men: 1200, sa: 2, ha: 1, df: 2, mv: "견인", spot: 4, rng: 10, ammo: 12, cost: 12, cap: 3 },
];

const sample: Citation[] = [
  { grade: "A", cite: "가짜 1차 문서(화면 개발용)", page: "12" },
  { grade: "C", cite: "가짜 백과 항목(화면 개발용)", page: null },
];

function unitType(faction: FactionId, s: Spec): UnitType {
  const cited = faction === "rok" && s.key === "inf";
  return {
    id: `${faction}-${s.key}` as UnitTypeId,
    faction,
    name: s.name,
    branch: s.branch,
    size: s.size,
    organization: `${s.size} 규모`,
    description: `${s.name} (가짜 자료)`,
    cost: s.cost,
    cap: s.cap,
    units: 1,
    stats: {
      strength: cited ? stat(s.men, sample, true) : stat(s.men),
      softAttack: stat(s.sa),
      hardAttack: stat(s.ha),
      defense: stat(s.df),
      mobility: stat(s.mv),
      detection: stat(s.spot),
      range: stat(s.rng),
      ammo: s.ammo === null ? null : stat(s.ammo),
    },
  };
}

export const catalog: Catalog = {
  factions,
  unitTypes: factions.flatMap((f) => specs.map((s) => unitType(f.id, s))),
  standardLoadouts: factions.map((f) => ({
    faction: f.id,
    units: [
      { typeId: `${f.id}-hq` as UnitTypeId, count: 1 },
      { typeId: `${f.id}-inf` as UnitTypeId, count: 4 },
      { typeId: `${f.id}-rec` as UnitTypeId, count: 1 },
      { typeId: `${f.id}-art` as UnitTypeId, count: 2 },
    ],
  })),
};

export function typeOf(id: UnitTypeId): UnitType | undefined {
  return catalog.unitTypes.find((t) => t.id === id);
}

const W = 44;
const H = 30;
const indices = (pred: (q: number, r: number) => boolean) =>
  Array.from({ length: W * H }, (_, i) => i).filter((i) => pred(i % W, Math.floor(i / W)));

export const demoMap: BattleMap = {
  id: "drill" as MapId,
  name: "훈련장",
  subtitle: "가짜 평지 전장",
  width: W,
  height: H,
  terrain: Array(W * H).fill("plain"),
  elevation: Array(W * H).fill(100),
  roads: indices((_, r) => r === 15),
  towns: indices((q, r) => q === 16 && r === 15),
  streams: [],
  objectives: [
    { id: "obj1", name: "갈림길", hex: { q: 16, r: 15 }, points: 3 },
    { id: "obj2", name: "북쪽 고개", hex: { q: 35, r: 5 }, points: 2 },
  ],
  history: "화면 개발용 가짜 전장이다.",
};

// 배치 구역: 방어측은 동쪽, 공격측은 서쪽 끝 다섯 줄.
export const deployZone = {
  attacker: indices((q) => q <= 4),
  defender: indices((q) => q >= 39),
};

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
