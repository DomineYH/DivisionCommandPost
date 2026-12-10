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
