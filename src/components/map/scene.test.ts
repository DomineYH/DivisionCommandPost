import { CanvasTextMetrics, Container, Graphics, Text } from "pixi.js";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { BattleSync, CommandId, ContactId, EnemyContact, Hex } from "@/api";
import { fixtureMap, fixtureSync, fixtureUnitTypes } from "@/components/map/fixture";
import { center, type Point } from "@/components/map/hex";
import { ENEMY_TWEEN_MS } from "@/components/map/motion";
import { dropView, MapScene, type SceneInput } from "@/components/map/scene";

test("a removed marker frees its drawing data right away, not at the next Pixi GC", () => {
  const sym = new Graphics().rect(0, 0, 10, 10).fill(0xffffff);
  const bg = new Graphics().rect(0, 0, 40, 12).fill(0x000000);
  const root = new Container({ children: [sym] });
  const label = new Container({ children: [bg, new Text({ text: "보병" })] });
  const contexts = [sym.context, bg.context];
  dropView({ root, label });
  expect(root.destroyed && label.destroyed).toBe(true);
  for (const c of contexts) expect(c.destroyed).toBe(true);
});

// 33: 시간에 따라 바뀌는 것이 없으면 그리지 않는다. 움직임이 끝나는 첫 프레임은 최종 모습으로 한 번 더 그리고 쉰다.
describe("the map draws only while something changes over time", () => {
  const clock = { t: 0 };
  beforeEach(() => {
    clock.t = 0;
    vi.spyOn(performance, "now").mockImplementation(() => clock.t);
    vi.spyOn(CanvasTextMetrics, "measureText").mockReturnValue({ width: 40, height: 13 } as CanvasTextMetrics); // node에는 캔버스가 없다
  });
  afterEach(() => vi.restoreAllMocks());

  type Probe = {
    frame(): boolean; update(i: SceneInput): void; toScreen(p: Point): Point; app: { canvas: { dataset: DOMStringMap } };
    views: Map<string, { root: Container; place: unknown }>; pendingTexts: Map<string, Text>; over: Graphics;
  };
  const map = fixtureMap();
  const base = fixtureSync(20);
  const unit = { ...base.myUnits.find((u) => !u.path.length && !u.patrol && u.order.type === "hold")!, hex: { q: 3, r: 3 } };
  const flowing = (o: Partial<BattleSync> = {}): BattleSync => ({
    ...base, pace: { speed: 1, paused: false, fixed: false }, myUnits: [unit], contacts: [], ghosts: [], events: [], pending: [], ...o,
  });
  const input = (sync: BattleSync): SceneInput => ({ map, sync, unitTypes: fixtureUnitTypes, selection: [], mode: "select", labels: "summary" });
  const sceneWith = (sync: BattleSync) => {
    const s = new (MapScene as unknown as new (app: unknown, on: unknown) => Probe)({ screen: { width: 1000, height: 700 }, canvas: { dataset: {} } }, {});
    s.update(input(sync));
    return s;
  };
  // [from, to) 구간을 16ms 프레임으로 돌리고 그린 횟수를 센다
  const frames = (s: Probe, from: number, to: number) => {
    let n = 0;
    for (clock.t = from; clock.t < to; clock.t += 16) if (s.frame()) n++;
    return n;
  };
  const one = (s: Probe, t: number) => frames(s, t, t + 1);
  const at = (s: Probe, key: string) => ({ x: s.views.get(key)!.root.position.x, y: s.views.get(key)!.root.position.y });
  const screenOf = (s: Probe, h: Hex) => s.toScreen(center(h));

  test("a flowing battle where nothing moves draws once after a sync, then rests", () => {
    const s = sceneWith(flowing());
    expect(one(s, 0)).toBe(1);
    expect(frames(s, 16, 2000)).toBe(0);
  });

  test("an enemy marker slides for 0.3 s, the first frame past the end draws its final hex and label, then it rests", () => {
    const c = { level: "unidentified", contactId: "c1" as ContactId, hex: { q: 8, r: 4 } } as EnemyContact;
    const s = sceneWith(flowing({ contacts: [c] }));
    frames(s, 0, 1000);
    clock.t = 1000;
    s.update(input(flowing({ contacts: [{ ...c, hex: { q: 9, r: 4 } }] })));
    expect(frames(s, 1000, 1000 + ENEMY_TWEEN_MS)).toBe(19); // 1000 … 1288
    expect(at(s, "c:c1")).not.toEqual(screenOf(s, { q: 9, r: 4 }));
    s.views.get("c:c1")!.place = "stale";
    expect(one(s, 1304)).toBe(1);
    expect(at(s, "c:c1")).toEqual(screenOf(s, { q: 9, r: 4 }));
    expect(s.views.get("c:c1")!.place).not.toBe("stale"); // 라벨 자리도 최종 위치로 다시 잡았다
    expect(frames(s, 1320, 3000)).toBe(0);
  });

  test("a pending command's countdown draws 0.0 on the first frame past its time, then rests", () => {
    const pending = [{ command: { id: "p1" as CommandId, unitId: unit.id, type: "stop" as const }, appliesInMs: 500 }];
    const s = sceneWith(flowing({ pending }));
    frames(s, 0, 400);
    expect(s.pendingTexts.get("p1")!.text).toContain("0.1");
    frames(s, 400, 500);
    expect(one(s, 504)).toBe(1);
    expect(s.pendingTexts.get("p1")!.text).toContain("0.0");
    expect(frames(s, 520, 2500)).toBe(0);
  });

  test("a shell burst fades in game time; the first frame past the fade clears it, then the map rests", () => {
    const events = [{ seq: 1, at: base.gameTime - 4.9, kind: "shelling" as const, hex: { q: 5, r: 5 }, by: "mine" as const }];
    const s = sceneWith(flowing({ events }));
    frames(s, 0, 100); // 배속 1: 현실 0.1초 = 게임 0.1분
    expect(s.over.context.instructions.length).toBeGreaterThan(0);
    expect(one(s, 104)).toBe(1);
    expect(s.over.context.instructions.length).toBe(0);
    expect(frames(s, 120, 2000)).toBe(0);
  });

  test("an own unit moves until it reaches the next hex; the arrival frame draws it there, then the map rests", () => {
    const mover = { ...unit, path: [{ q: 4, r: 3 }], nextHexAt: base.gameTime + 0.5, order: { type: "move" as const, to: { q: 4, r: 3 } } };
    const s = sceneWith(flowing({ myUnits: [mover] }));
    expect(frames(s, 0, 500)).toBe(32);
    expect(at(s, `u:${unit.id}`)).not.toEqual(screenOf(s, { q: 4, r: 3 }));
    expect(one(s, 504)).toBe(1);
    expect(at(s, `u:${unit.id}`)).toEqual(screenOf(s, { q: 4, r: 3 }));
    expect(frames(s, 520, 2500)).toBe(0);
  });

  test("a paused battle with a moving unit does not redraw", () => {
    const mover = { ...unit, path: [{ q: 4, r: 3 }], nextHexAt: base.gameTime + 0.5 };
    const s = sceneWith({ ...flowing({ myUnits: [mover] }), pace: { speed: 1, paused: true, fixed: false } });
    expect(one(s, 0)).toBe(1);
    expect(frames(s, 16, 2000)).toBe(0);
  });

  // 시험은 캔버스의 data-contacts로 적 표지를 찾아 누른다. 받은 sync가 아니라 그려서 클릭이 맞는 자리여야 한다
  test("the canvas lists enemy marks only where they are drawn and clickable: not before a frame draws a new sync, not while one slides", () => {
    const c = { level: "unidentified", contactId: "c1" as ContactId, hex: { q: 8, r: 4 } } as EnemyContact;
    const s = sceneWith(flowing({ contacts: [c] }));
    const listed = () => s.app.canvas.dataset.contacts;
    expect(listed()).toBeUndefined(); // 받았지만 아직 그리지 않았다
    one(s, 0);
    expect(listed()).toBe(JSON.stringify([{ id: "c1", q: 8, r: 4, level: "unidentified" }]));
    clock.t = 1000;
    s.update(input(flowing({ contacts: [{ ...c, hex: { q: 9, r: 4 } }] })));
    expect(listed()).toBeUndefined();
    frames(s, 1000, 1000 + ENEMY_TWEEN_MS);
    expect(listed()).toBeUndefined(); // 미끄러지는 중
    one(s, 1304);
    expect(listed()).toBe(JSON.stringify([{ id: "c1", q: 9, r: 4, level: "unidentified" }]));
  });
});
