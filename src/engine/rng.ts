// 데모의 mulberry32 [Demo:180]를 상태 하나(State.rng)로 옮긴 것. 상태는 데모 클로저의 a다.
export function rand(s: { rng: number }): number {
  const a = (s.rng + 0x6d2b79f5) | 0;
  s.rng = a;
  let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
