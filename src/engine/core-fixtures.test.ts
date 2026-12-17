// Rust 코어(crates/core)의 대조 자료. 기대값은 전부 이 TS 엔진이 낸다. 코어의 tests/parity.rs가 읽는다.
// 평소에는 파일이 지금 엔진과 같은지 보고, UPDATE_CORE_FIXTURES=1이면 파일을 다시 쓴다.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import { estimate } from "./combat";
import { MAPS, RAW_MAPS } from "./data/maps";
import { NATIONS } from "./data/nations";
import { SCENARIOS, WX } from "./data/scenarios";
import { aiPick, autoDeploy, buildRoster, canPlace, type Picks } from "./deploy";
import { dist, los } from "./hex";
import { hexMinutes } from "./move";
import { pow } from "./num";
import { rand } from "./rng";
import { SIDES, type Game, type MapId, type Mobility, type NationId, type Unit, type WxKind } from "./types";
import { baseRange } from "./vision";
import { genWeather } from "./weather";

const MAP_IDS: MapId[] = ["dabu", "baek", "hoeng"];
const NATION_IDS: NationId[] = ["rok", "kpa", "pva", "ija"];
const MOBILITIES: Mobility[] = ["foot", "truck", "horse", "track"];
const WX_KINDS: WxKind[] = ["clear", "cloud", "rain", "storm", "snow", "fog"];
const TWO32 = 2 ** 32;
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const stateOf = (seed: number) => ({ rng: (seed || 12345) | 0 }); // battle.ts newGame
const bits = (a: ArrayLike<unknown>) => Array.from(a, (x) => (x ? "1" : "0")).join("");

// 십진수 → 코어의 고정소수점 raw(2^-32 단위, 반올림은 +∞ 쪽). 데모 값은 소수 셋째 자리 안이라 1000배가 정수다.
function raw(x: number) {
  const milli = Math.round(x * 1000);
  if (milli / 1000 !== x) throw new Error(`소수 셋째 자리를 넘는다: ${x}`);
  return Number((BigInt(milli) * 2n ** 33n + 1000n) / 2000n);
}

const fixtures: Record<string, () => unknown> = {
  rng: () => [0, 1, 99, 12345, 987654321, 4294967295].map((seed) => {
    const s = stateOf(seed), u32 = range(64).map(() => rand(s) * TWO32), below = range(64).map((i) => { const n = [3, 7, 1000, 1320][i % 4]; return [n, (rand(s) * n) | 0]; });
    return { seed, u32, below, state: s.rng >>> 0 };
  }),

  num: () => {
    const s = { rng: 46 }, edges = [0.115, 0.214, 1, 5.98, 9.38].map((r) => Math.round(r * TWO32));
    const rs = [...edges, 9277642512, 9277642513, ...range(1993).map(() => Math.round(pow(2, rand(s) * 12 - 6) * TWO32))];
    return {
      // 입력을 먼저 raw로 바꾸고 그 값을 거듭제곱한다(입력의 반올림이 오차에 섞이지 않게).
      pow: rs.map((r) => [r, Math.round(pow(r / TWO32, 0.9) * TWO32), Math.round(pow(r / TWO32, -0.9) * TWO32)]),
    };
  },

  data: () => ({
    nations: NATION_IDS.map((id) => {
      const n = NATIONS[id];
      return {
        ...n, night: raw(n.night), supply: raw(n.supply), mtnf: raw(n.mtnf), nmove: !!n.nmove,
        items: n.items.map((t) => ({ ...t, sa: raw(t.sa), ha: raw(t.ha), df: raw(t.df), vr: raw(t.vr), vo: raw(t.vo), fp: raw(t.fp) })),
      };
    }),
    scenarios: MAP_IDS.map((id) => { const s = SCENARIOS[id], c = s.clim; return { ...s, clim: { ...c, wet: raw(c.wet), keep: raw(c.keep), heavy: raw(c.heavy), fog: raw(c.fog) } }; }),
    wx: WX_KINDS.map((k) => ({ n: WX[k].n, spot: raw(WX[k].spot), art: raw(WX[k].art) })),
    maps: RAW_MAPS.map(({ id, name, sub, date, cols, rows, el, ter, st, rd, objs, towns }) => ({ id, name, sub, date, cols, rows, el, ter, st, rd, objs, towns })),
  }),

  hex: () => MAP_IDS.map((id) => {
    const m = MAPS[id], s = { rng: 99 }, row = (a: number, b: number) => [a, b, dist(m, a, b), +los(m, a, b)];
    return {
      id, townA: bits(m.townA), cx: Array.from(m.cx), cz: Array.from(m.cz), nb: m.nb, objIdx: m.objIdx,
      pairs: range(3000).map(() => { const a = (rand(s) * m.n) | 0, b = (rand(s) * m.n) | 0; return row(a, b); }),
      // ADR 0001 결정 6의 회귀 기준 쌍
      notable: id === "dabu" ? [row(1, 120), row(3, 367), row(87, 175)] : [],
    };
  }),

  weather: () => MAP_IDS.flatMap((id) => [...range(98), 12345, 987654321].map((seed) => {
    const s = stateOf(seed), wx = genWeather(SCENARIOS[id], s, 13);
    return { map: id, seed, wx: wx.map((w) => [w.k, w.temp + 0, w.h]), state: s.rng >>> 0 };
  })),

  // 걸음 하나의 분(hexMinutes)과 도착 틱. 세 건 가운데 하나는 도로 칸, 하나는 하천·강 칸에서 이웃으로 간다(무작위 칸만으로는 드물다).
  move: () => {
    const s = { rng: 47 }, pick = <T>(xs: readonly T[]) => xs[(rand(s) * xs.length) | 0];
    const starts = MAP_IDS.map((id) => { const m = MAPS[id], all = range(m.n); return [all, all.filter((i) => m.rdA[i]), all.filter((i) => m.stA[i] || m.terA[i] === 3)]; });
    return range(3000).map((i) => {
      const map = i % 3, m = MAPS[MAP_IDS[map]], nation = pick(NATION_IDS), item = (rand(s) * NATIONS[nation].items.length) | 0;
      const k = pick(WX_KINDS), night = rand(s) < 0.5, from = pick(starts[map][((i / 3) | 0) % 3]), to = pick(m.nb[from]);
      const g = { map: m, scn: SCENARIOS[MAP_IDS[map]], wx: { k }, night, sides: { attacker: { nation } } } as unknown as Game;
      const min = hexMinutes(g, { t: NATIONS[nation].items[item], side: "attacker" } as Unit, from, to);
      // 4분의 1분 단위의 도착. 배정밀도의 오차(10^-9분보다 훨씬 작다)로 한 틱 올라가지 않게 한다.
      return [MAP_IDS[map], nation, item, k, +night, from, to, ...(min === Infinity ? [null, null] : [Math.round(min * TWO32), Math.ceil(min * 4 - 1e-9)])];
    });
  },

  vision: () => [2, 3, 6].flatMap((spot) => [false, true].flatMap((night) => WX_KINDS.map((k) => [spot, +night, k, baseRange({ night, wx: { k } } as Game, { t: { spot } } as Unit)]))),

  // 전투력 비(estimate): 공격 A, 방어 D, 비 r을 2^-40 단위로. 세 건 가운데 하나는 마을을 치고, 하나는 강에서(강이 있는 전장이면) 친다.
  // 병력·조직력은 4분의 1% 단위, 진지는 분이다. friends는 대상 둘레의 아군 [편제 번호, 칸]이다.
  combat: () => {
    const s = { rng: 48 }, pick = <T>(xs: readonly T[]) => xs[(rand(s) * xs.length) | 0], upTo = (n: number) => (rand(s) * (n + 1)) | 0;
    const cells = MAP_IDS.map((id) => { const m = MAPS[id], all = range(m.n), river = all.filter((i) => m.terA[i] === 3); return [all, all.filter((i) => m.townA[i]), river.length ? river : all]; });
    return range(2000).map((i) => {
      const map = i % 3, m = MAPS[MAP_IDS[map]], kind = ((i / 3) | 0) % 3, at = pick(cells[map][kind]);
      const near = (j: number) => pick(m.nb[j]), [from, to] = kind < 2 ? [near(at), at] : [at, near(at)];
      const unit = () => { const nation = pick(NATION_IDS); return { nation, item: upTo(NATIONS[nation].items.length - 1), str: 49 + upTo(351), org: upTo(400) }; };
      const a = unit(), d = unit(), ent = upTo(540), k = pick(WX_KINDS), night = rand(s) < 0.5;
      const friends = range(upTo(5)).map(() => [upTo(NATIONS[a.nation].items.length - 1), near(to)]);
      const body = (nation: NationId, item: number, idx: number, str: number, org: number) => ({ t: NATIONS[nation].items[item], side: "attacker", alive: true, idx, str: str / 4, org: org / 4, ent: ent / 180 }) as Unit;
      const me = body(a.nation, a.item, from, a.str, a.org), units = [me, ...friends.map(([item, idx]) => body(a.nation, item, idx, 400, 400))];
      const e = estimate({ map: m, wx: { k }, night, sides: { attacker: { nation: a.nation } }, units } as unknown as Game, me, body(d.nation, d.item, to, d.str, d.org));
      return [MAP_IDS[map], k, +night, [a.nation, a.item, from, a.str, a.org], [d.nation, d.item, to, d.str, d.org, ent], friends, ...[e.A, e.D, e.r].map((x) => Math.round(x * 2 ** 40))];
    });
  },

  deploy: () => {
    const dense = (n: NationId, p: Picks) => NATIONS[n].items.map((it) => p[it.id] || 0);
    const all = (n: NationId): Picks => Object.fromEntries(NATIONS[n].items.map((it) => [it.id, it.max]));
    const crowd = (n: NationId): Picks => Object.fromEntries(NATIONS[n].items.map((it) => [it.id, it.id === "hq" || it.id === "reg" ? 1 : 6]));
    const items = NATION_IDS.flatMap((n) => NATIONS[n].items);
    return {
      aiPick: NATION_IDS.map((nation) => ({ nation, byCredits: range(261).map((c) => dense(nation, aiPick(nation, c))) })),
      buildRoster: NATION_IDS.flatMap((nation) => [aiPick(nation, 100), aiPick(nation, 130), all(nation)].map((p) => ({
        nation, picks: dense(nation, p), roster: buildRoster(nation, p).map((x) => [x.item.id, x.name, x.grp]),
      }))),
      // 크레딧 편성 넷, 전부 상한, 그리고 같은 자리를 다투어 밀려나는 일이 잦은 편성 하나
      autoDeploy: MAP_IDS.flatMap((map) => NATION_IDS.flatMap((nation) => SIDES.flatMap((side) => [...[40, 100, 130, 250].map((c) => aiPick(nation, c)), all(nation), crowd(nation)].map((p) => ({
        map, nation, side, picks: dense(nation, p), idx: autoDeploy(MAPS[map], side, buildRoster(nation, p).map((x) => x.item)),
      }))))),
      canPlace: MAP_IDS.flatMap((map) => SIDES.flatMap((side) => MOBILITIES.map((mv) => {
        const m = MAPS[map], t = items.find((x) => x.mv === mv)!, occ = new Uint8Array(m.n);
        return { map, side, mv, cells: bits(range(m.n).map((i) => canPlace(m, side, t, i, occ))) };
      }))),
    };
  },
};

const DIR = new URL("../../crates/core/tests/fixtures/", import.meta.url);

test.each(Object.keys(fixtures))("코어 대조 자료 %s.json은 지금 TS 엔진이 낸 값이다", (name) => {
  const file = new URL(`${name}.json`, DIR), now = fixtures[name]();
  if (process.env.UPDATE_CORE_FIXTURES) { mkdirSync(DIR, { recursive: true }); writeFileSync(file, JSON.stringify(now) + "\n"); }
  expect(now).toEqual(JSON.parse(readFileSync(file, "utf8")));
});
