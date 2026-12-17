// 개발용 설정: 지연(0·1·3초)과 자동 로그인. 실제 API를 붙이는 M3·M4에서 지운다.
import { liveServer } from "@/api/fake/seed";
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
  liveServer()?.setDelay(sec); // 서버가 아직 없으면 만들 때 읽는다
}

const SIGN_IN = "dcp.dev.signIn";

// 켜져 있으면 표시 이름이 있는 개발 사용자로 시작한다(e2e 기본값). 다음에 페이지를 열 때부터 적용된다.
// 손으로 켜려면 브라우저 콘솔에서 localStorage.setItem("dcp.dev.signIn", "1")
export function getAutoSignIn(): boolean {
  return localStorage.getItem(SIGN_IN) === "1";
}

export function setAutoSignIn(on: boolean) {
  localStorage.setItem(SIGN_IN, on ? "1" : "0");
}
