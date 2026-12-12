import { expect, test } from "vitest";
import { isRunning, playback, startPlayback, type Playback, type PlaybackAction } from "@/components/replay/playback";

const run = (p: Playback, ...actions: PlaybackAction[]) => actions.reduce(playback, p);
const tick = (minutes: number): PlaybackAction => ({ type: "tick", minutes });

test("a tick handled after a pause does not move the replay (F-1)", () => {
  const p = run(startPlayback(180), { type: "play" }, tick(6), { type: "pause" }, tick(6), tick(6));
  expect(p).toMatchObject({ at: 6, playing: false });
});

test("reaching the end stops playing, and moving the bar back afterwards stays stopped (F-2)", () => {
  const end = run(startPlayback(180), { type: "seek", at: 170 }, { type: "play" }, tick(6), tick(6));
  expect(end).toMatchObject({ at: 180, playing: false });
  const back = run(end, { type: "seek", at: 100 }, tick(6));
  expect(back).toMatchObject({ at: 100, playing: false });
  expect(isRunning(back)).toBe(false);
});

test("play at the end does not rewind; after moving back it plays from there (F-1)", () => {
  const end = run(startPlayback(180), { type: "seek", at: 180 });
  expect(run(end, { type: "play" }, tick(5))).toMatchObject({ at: 180, playing: false });
  expect(run(end, { type: "seek", at: 30 }, { type: "play" }, tick(5))).toMatchObject({ at: 35, playing: true });
});

test("while the bar is held, play does not advance and the bar shows the drag; release jumps there and play continues (F-4)", () => {
  const held = run(startPlayback(180), { type: "play" }, tick(10), { type: "grab" }, { type: "seek", at: 120 }, tick(6));
  expect(held).toMatchObject({ at: 10, draft: 120, playing: true });
  expect(isRunning(held)).toBe(false);
  expect(run(held, { type: "release" }, tick(6))).toMatchObject({ at: 126, draft: null, playing: true });
});

// 불변식: 어떤 전이 뒤에도 재생 위치가 끝이면 재생 중이 아니다. 끝에서 멈춘 뒤 막대를 뒤로 옮겨도 저절로 돌지 않는다(rev-r2 F-1).
const D = 180;
const at = (n: number) => [0, 1, D - 1, D][n % 4]; // 처음과 끝, 그 둘레
function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
}
function randomAction(r: () => number): PlaybackAction {
  const n = Math.floor(r() * 100);
  switch (Math.floor(r() * 6)) {
    case 0: return tick([1, 2, 6, 60, 500][n % 5]);
    case 1: return { type: "play" };
    case 2: return { type: "pause" };
    case 3: return { type: "seek", at: at(n) };
    case 4: return { type: "grab" };
    default: return { type: "release" };
  }
}

test("after every transition, a replay standing at the end is not playing", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const r = rng(seed);
    let p = startPlayback(D);
    for (let i = 0; i < 40; i++) {
      const a = randomAction(r);
      p = playback(p, a);
      if (p.at >= p.duration) expect({ seed, i, a, playing: p.playing }).toMatchObject({ playing: false });
    }
  }
});

test.each<[string, PlaybackAction[]]>([
  ["seek to the end while playing", [{ type: "play" }, tick(5), { type: "seek", at: D }]],
  ["drag to the end and release while playing", [{ type: "play" }, tick(5), { type: "grab" }, { type: "seek", at: D }, { type: "release" }]],
])("%s, then moving the bar back stays stopped", (_, actions) => {
  const end = run(startPlayback(D), ...actions);
  expect(end).toMatchObject({ at: D, playing: false });
  const back = run(end, { type: "seek", at: 100 }, tick(5));
  expect(back).toMatchObject({ at: 100, playing: false });
});
