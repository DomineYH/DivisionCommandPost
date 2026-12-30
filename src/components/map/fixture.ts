import type {
  Basis, BattleMap, BattleSync, Branch, CommandId, ContactId, EnemyContact, Ghost, Hex, MapId, MatchId, OwnUnit, Terrain, UnitId,
  UnitType, UnitTypeId, EventCursor,
} from "@/api";

// 측정·스크린숏 전용 고정 자료: 지형이 고르게 섞인 지도와 부대 표지 n개(아군 60%, 식별 25%, 미식별 10%, 잔상 5%).
// 각본 전투에는 부대가 적어 렌더러 부하를 볼 수 없어서 둔다. /battle?fixture=200 으로만 불러온다.
const W = 44, H = 30;

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const cube = (h: Hex) => ({ x: h.q - ((h.r - (h.r & 1)) >> 1), z: h.r });
function dist(a: Hex, b: Hex) {
  const p = cube(a), q = cube(b), dx = p.x - q.x, dz = p.z - q.z;
  return Math.max(Math.abs(dx), Math.abs(dz), Math.abs(dx + dz));
}
const all: Hex[] = Array.from({ length: W * H }, (_, i) => ({ q: i % W, r: Math.floor(i / W) }));
const idx = (h: Hex) => h.r * W + h.q;

const basis: Basis = { estimated: false, sources: [], rule: null };
const stat = <T>(value: T) => ({ value, ...basis });
const SPECS: [Branch, string, number, number, number][] = [
  ["inf", "II", 2400, 0, 4], ["art", "II", 1200, 10, 4], ["mor", "I", 300, 4, 4], ["arm", "II", 800, 0, 4],
  ["rec", "I", 600, 0, 6], ["eng", "I", 500, 0, 4], ["at", "I", 400, 0, 4], ["hq", "XX", 600, 0, 4],
];
export const fixtureUnitTypes: UnitType[] = SPECS.map(([branch, size, men, range, spot]) => ({
  id: `fx-${branch}` as UnitTypeId,
  faction: "rok",
  name: branch,
  branch,
  size,
  organization: "",
  description: "",
  cost: 0,
  costBasis: basis,
  cap: 0,
  capBasis: basis,
  units: 1,
  stats: {
    strength: stat(men), softAttack: stat(1), hardAttack: stat(1), defense: stat(1),
    mobility: stat(""), detection: stat(spot), range: stat(range), ammo: null,
  },
}));

export function fixtureMap(): BattleMap {
  const hills = [[34, 4, 430, 7], [7, 5, 340, 6], [28, 20, 250, 3.2], [11, 24, 220, 4], [40, 25, 300, 5], [18, 2, 300, 5]];
  const elevation = all.map(({ q, r }) =>
    Math.round(70 + hills.reduce((e, [c, rr, h, s]) => e + h * Math.exp(-((q - c) ** 2 + (r - rr) ** 2) / (2 * s * s)), 0) + 20 * Math.sin(q * 0.7 + r * 0.3)));
  const river = all.filter((h) => h.r === 12 + Math.round(2 * Math.sin(h.q / 5))).map(idx);
  const terrain: Terrain[] = elevation.map((e, i) => (river.includes(i) ? "river" : e > 330 ? "mountain" : e > 200 ? "hill" : "plain"));
  return {
    id: "fixture" as MapId,
    name: "측정용 전장",
    subtitle: "",
    width: W,
    height: H,
    terrain,
    elevation,
    roads: all.filter((h) => h.q === 21 || h.r === 22).map(idx),
    towns: [idx({ q: 21, r: 22 }), idx({ q: 9, r: 22 }), idx({ q: 35, r: 22 })],
    streams: all.filter((h) => h.q === 30 + Math.round(Math.sin(h.r / 3)) && h.r < 12).map(idx),
    objectives: [
      { id: "o1", name: "교차로", hex: { q: 21, r: 22 }, points: 3 },
      { id: "o2", name: "328고지", hex: { q: 28, r: 20 }, points: 2 },
    ],
    startHour: 6,
    history: "",
  };
}

export function fixtureSync(n = 200, o: { night?: boolean } = {}): BattleSync {
  const rnd = rng(19500803);
  const pick = (from: Hex[]) => from.splice(Math.floor(rnd() * from.length), 1)[0];
  const west = all.filter((h) => h.q < 24), east = all.filter((h) => h.q >= 20);
  const nOwn = Math.max(1, Math.round(n * 0.6)), nId = Math.min(n - nOwn, Math.round(n * 0.25));
  const nUn = Math.min(n - nOwn - nId, Math.round(n * 0.1)), nGhost = n - nOwn - nId - nUn;
  const myUnits: OwnUnit[] = Array.from({ length: nOwn }, (_, i) => {
    const [branch, , men] = SPECS[i % SPECS.length];
    const hex = pick(west), moving = i % 4 === 0, attack = i % 12 === 0;
    const path = moving ? [1, 2, 3].map((k) => ({ q: Math.min(W - 1, hex.q + k), r: hex.r })) : [];
    return {
      id: `u${i}` as UnitId, typeId: `fx-${branch}` as UnitTypeId, name: `제${i + 1}대대`, branch, group: `${(i % 6) + 1}연대`, hex,
      strength: Math.round(men * (0.6 + 0.4 * rnd())), strengthMax: men, morale: Math.round(30 + 65 * rnd()),
      ammo: null, ammoMax: null, entrench: (i % 4) as 0 | 1 | 2 | 3, status: "ok",
      order: attack ? { type: "attack", target: "c0" as ContactId } : moving ? { type: "move", to: path[2] } : { type: "hold" },
      path, nextHexAt: moving ? 62 + (i % 3) : null, manual: false, emplaced: null,
      patrol: i === 4 ? { to: { q: hex.q + 4, r: hex.r }, returnsAt: 90 } : null,
    };
  });
  const contacts: EnemyContact[] = [
    ...Array.from({ length: nId }, (_, i): EnemyContact => ({
      level: "identified", contactId: `c${i}` as ContactId, hex: pick(east), branch: SPECS[i % 4][0],
      strengthApprox: Math.round(500 + 2000 * rnd()), entrenched: i % 2 === 0, moving: i % 3 === 0,
    })),
    ...Array.from({ length: nUn }, (_, i): EnemyContact => ({ level: "unidentified", contactId: `c${nId + i}` as ContactId, hex: pick(east) })),
  ];
  const ghosts: Ghost[] = Array.from({ length: nGhost }, (_, i) => ({ hex: pick(east), lastSeenAt: 60 - 5 * (i + 1) }));
  const visible = new Set<number>();
  for (const u of myUnits) for (const h of all) if (dist(u.hex, h) <= 4) visible.add(idx(h));
  return {
    phase: "battle", matchId: "fixture" as MatchId, kind: "solo", mySide: "attacker", mapId: "fixture" as MapId, rev: 1,
    opponent: null, acks: [], gameTime: 60, remainingMin: 120,
    pace: { speed: 1, paused: true, fixed: false }, weather: { kind: "clear", tempC: 24 },
    night: !!o.night, sunsetAt: 780, myUnits, mapWidth: W, visibleHexes: [...visible].sort((a, b) => a - b),
    contacts, ghosts, enemy: { asOf: 60, ageMs: 0, refreshMs: 2000 },
    events: [
      { seq: 1, at: 59, kind: "shelling", hex: (contacts[0] ?? myUnits[0]).hex, by: "mine" },
      { seq: 2, at: 58, kind: "shelling", hex: myUnits[0].hex, by: "enemy" },
    ],
    cursor: "2" as EventCursor,
    score: { mine: { objectives: 0, enemyLosses: 0, bonus: 0 }, enemy: { objectives: 5, enemyLosses: 0, bonus: 0 } },
    objectives: [{ id: "o1", owner: "defender" }, { id: "o2", owner: "attacker" }],
    command: { setup: { mode: "manual" }, usage: null },
    pending: [
      { command: { id: "p1" as CommandId, unitId: myUnits[0].id, type: "move", to: { q: myUnits[0].hex.q, r: Math.min(H - 1, myUnits[0].hex.r + 2) } }, appliesInMs: 5_000 },
      ...contacts.slice(0, 1).map((c) => ({ command: { id: "p2" as CommandId, unitId: myUnits[0].id, type: "fire" as const, at: c.hex }, appliesInMs: 5_000 })),
    ],
  };
}
