// 규칙 코어의 WASM 빌드. pkg/는 npm run wasm이 만든다(커밋하지 않는다).
import { ApiError } from "@/api/errors";
import init, * as wasm from "@/api/core/pkg/rules_wasm";
import type { Hex } from "@/api/types";

// 문자열로 받는 이름(전장·공격측/방어측·진영)과 칸 번호는 코어가 검사하고, 받을 수 없으면 그 인자의 이름을 던진다.
export { aiPick, autoDeploy, buildRoster, canPlace, credits, dist, Live, Replay, zone } from "@/api/core/pkg/rules_wasm";

// 브라우저에서 코어를 싣는다. 글루가 한 번만 싣고, 실패는 기억하지 않아 다음 호출이 다시 시도한다.
export async function ready(): Promise<void> {
  try {
    await init();
  } catch {
    throw new ApiError("unavailable");
  }
}

export interface Versions {
  rule: string;
  data: string;
  stateFormat: number;
}

export const versions = (): Versions => JSON.parse(wasm.versions());

// 코어가 내는 부대. 수는 모두 정수라 탄약이 10배다. 놓지 않은 부대의 칸은 null이다.
export type CoreUnit = { hex: Hex | null; ammo10: number | null };
export function toUnit<T extends CoreUnit>({ ammo10, ...u }: T) {
  return { ...u, ammo: ammo10 === null ? null : ammo10 / 10 };
}

// 전투 중의 부대. 놓이지 못해 시작과 함께 빠진 부대는 칸이 없지만, API의 전투 부대에는 칸이 있어야 한다.
export type Wire<U> = Omit<U, "ammo" | "hex"> & CoreUnit;
export const toBattleUnit = <T extends CoreUnit>(unit: T) => {
  const u = toUnit(unit);
  return { ...u, hex: u.hex ?? { q: 0, r: 0 } };
};
