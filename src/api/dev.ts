// 개발용 지연 설정(0·1·3초). 실제 API를 붙이는 M3·M4에서 지운다.
import { devServer } from "@/api/fake/seed";
import type { Delay } from "@/api/fake/server";

const KEY = "dcp.dev.delaySec";
export const DELAYS: readonly Delay[] = [0, 1, 3];

export function getDelay(): Delay {
  const raw = localStorage.getItem(KEY);
  const v = raw === null ? 1 : Number(raw);
  return DELAYS.includes(v as Delay) ? (v as Delay) : 1;
}

export function setDelay(sec: Delay) {
  if (!DELAYS.includes(sec)) throw new Error(`지연은 ${DELAYS.join("·")}초 중 하나다`);
  localStorage.setItem(KEY, String(sec));
  devServer(sec).setDelay(sec);
}
