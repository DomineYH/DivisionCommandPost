import type { BattleSync, ContactId, EnemyContact, GameMinute, Hex, OwnUnit, UnitId } from "@/api";
import { center, type Point } from "@/components/map/hex";
import { SHELL_FADE_MIN } from "@/components/map/overlays";

export const ENEMY_TWEEN_MS = 300;

const same = (a: Hex, b: Hex) => a.q === b.q && a.r === b.r;
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const lerp = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

// sync 뒤 흐른 현실 시간만큼 게임 시각을 앞으로 민다. 배속 1이면 현실 1초가 게임 1분이다.
export const gameNow = (s: BattleSync, elapsedMs: number): GameMinute =>
  s.gameTime + (s.pace.paused ? 0 : (elapsedMs / 1000) * s.pace.speed);

// 적: 같은 contactId로 받은 앞뒤 두 칸만 쓴다. 새 접촉은 제자리에서 시작한다.
export type Track = { from: Hex; to: Hex; start: number };

export function updateTracks(prev: Map<ContactId, Track>, contacts: EnemyContact[], now: number) {
  const next = new Map<ContactId, Track>();
  for (const c of contacts) {
    const old = prev.get(c.contactId);
    next.set(c.contactId, !old ? { from: c.hex, to: c.hex, start: now } : same(old.to, c.hex) ? old : { from: old.to, to: c.hex, start: now });
  }
  return next;
}

export const trackPoint = (t: Track, now: number) => lerp(center(t.from), center(t.to), clamp01((now - t.start) / ENEMY_TWEEN_MS));
export const atRest = (t: Track, now: number) => same(t.from, t.to) || now - t.start >= ENEMY_TWEEN_MS;

// 아군: 지금 칸에 들어온 게임 시각(처음 본 경우 처음 본 시각)부터 nextHexAt까지 path[0]으로 옮겨 그린다.
export type Step = { hex: Hex; start: GameMinute };

export function updateSteps(prev: Map<UnitId, Step>, units: OwnUnit[], gameTime: GameMinute) {
  const next = new Map<UnitId, Step>();
  for (const u of units) {
    const old = prev.get(u.id);
    next.set(u.id, old && same(old.hex, u.hex) ? old : { hex: u.hex, start: gameTime });
  }
  return next;
}

export function unitPoint(u: OwnUnit, step: Step, now: GameMinute): Point {
  if (!u.path.length || u.nextHexAt === null) return center(u.hex);
  const span = u.nextHexAt - step.start;
  return lerp(center(u.hex), center(u.path[0]), span > 0 ? clamp01((now - step.start) / span) : 1);
}

// 시간에 따라 그림이 바뀌는 것이 있는가: 적 표지 보간, 전송 중 명령의 남은 초, 움직이는 아군, 흐려지는 탄착.
// 시간에 기대는 그리기를 더하면 여기에도 더한다. 거짓이면 장면은 바뀐 때만 그린다.
export function animated(s: BattleSync, tracks: Map<ContactId, Track>, receivedAt: number, now: number) {
  const since = now - receivedAt, gm = gameNow(s, since);
  return [...tracks.values()].some((t) => now - t.start < ENEMY_TWEEN_MS) ||
    s.pending.some((p) => p.appliesInMs > since) ||
    (!s.pace.paused && (
      s.myUnits.some((u) => u.status !== "destroyed" && u.path.length > 0 && u.nextHexAt !== null && gm < u.nextHexAt) ||
      s.events.some((e) => e.kind === "shelling" && gm - e.at <= SHELL_FADE_MIN)));
}
