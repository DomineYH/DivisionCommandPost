import { expect, test } from "vitest";
import { ManualClock } from "@/api/fake/clock";
import { Notifier } from "@/api/fake/notifier";

test("ManualClock fires due timers in time order and skips cancelled ones", () => {
  const clock = new ManualClock(1000);
  const seen: string[] = [];
  clock.setTimeout(() => seen.push("b@300"), 300);
  const cancel = clock.setTimeout(() => seen.push("x"), 100);
  clock.setTimeout(() => {
    seen.push(`a@${clock.now()}`);
    clock.setTimeout(() => seen.push(`c@${clock.now()}`), 50);
  }, 200);
  cancel();
  clock.advance(249);
  expect(seen).toEqual(["a@1200"]);
  clock.advance(100);
  expect(seen).toEqual(["a@1200", "c@1250", "b@300"]);
  expect(clock.now()).toBe(1349);
});

test("notifications arrive later through the clock, never inside the call", () => {
  const clock = new ManualClock();
  const n = new Notifier(clock);
  let calls = 0;
  n.subscribe("lobby", () => calls++);
  n.notify("lobby");
  expect(calls).toBe(0);
  clock.advance(0);
  expect(calls).toBe(1);
});

test("unsubscribing stops callbacks even with a timer already queued, and twice is fine", () => {
  const clock = new ManualClock();
  const n = new Notifier(clock);
  let calls = 0;
  const off = n.subscribe("room:1", () => calls++);
  n.notify("room:1");
  off();
  off();
  clock.advance(10);
  expect(calls).toBe(0);
});

test("a throwing subscriber does not stop the others", () => {
  const clock = new ManualClock();
  const n = new Notifier(clock);
  let calls = 0;
  n.subscribe("k", () => {
    throw new Error("boom");
  });
  n.subscribe("k", () => calls++);
  n.notify("k");
  clock.advance(0);
  expect(calls).toBe(1);
});
