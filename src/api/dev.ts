// 개발용: 가짜 서버 인스턴스와 지연 설정(0·1·3초). 실제 API를 붙이는 M3·M4에서 지운다.
import { systemClock } from "@/api/fake/clock";
import { seed } from "@/api/fake/seed";
import { FakeServer, type Delay } from "@/api/fake/server";

const KEY = "dcp.dev.delaySec";
export const DELAYS: readonly Delay[] = [0, 1, 3];
let server: FakeServer | null = null;

export function getDelay(): Delay {
  const raw = localStorage.getItem(KEY);
  const v = raw === null ? 1 : Number(raw);
  return DELAYS.includes(v as Delay) ? (v as Delay) : 1;
}

export function setDelay(sec: Delay) {
  if (!DELAYS.includes(sec)) throw new Error(`지연은 ${DELAYS.join("·")}초 중 하나다`);
  localStorage.setItem(KEY, String(sec));
  fakeServer().setDelay(sec);
}

export function fakeServer(): FakeServer {
  if (!server) {
    server = new FakeServer({ clock: systemClock, delaySec: getDelay() });
    seed(server);
  }
  return server;
}
