import type { Replay, ReplayFrame, ReplayPlayer, ReplayUnit } from "@/api/types";
import { Replay as CoreReplay, toBattleUnit, type Wire } from "@/api/core";
import { ApiError } from "@/api/errors";

// 리플레이 재생기(계획 5장): 코어가 기록의 편성·배치·시드로 전투를 다시 만들고 inputs를 같은 순서로 먹인다. 내장 AI는 재생 때 다시 돈다.
// 게임 분 k의 상태 = k분까지 걸은 뒤, 진영 시야를 지연 0 규칙으로 갱신하고, at = k인 입력을 order 순으로 넣은 상태.
// 진영 시야(접촉 번호·잔상·본 손실)는 재생기 안에서만 뜻이 있다. 실제 전투의 번호와 점수 갱신 시점은 지연에 따라 달랐다.
type CoreFrame = ReplayFrame extends infer F ? (F extends ReplayFrame ? Omit<F, "units"> & { units: Wire<ReplayUnit>[] } : never) : never;

// 판(ruleVersion·dataVersion)이 다르거나 기록이 맞지 않으면 코어가 까닭의 코드를 던진다(C7).
// 열 때는 걷지 않는다: 전투가 기록보다 먼저 끝나는지는 그 분에 닿아야 안다.
function orUnavailable<T>(call: () => T): T {
  try {
    return call();
  } catch (e) {
    throw new ApiError("unavailable", String(e));
  }
}

export function replayPlayer(r: Replay): ReplayPlayer {
  const core = orUnavailable(() => CoreReplay.open(JSON.stringify(r)));
  const duration = core.duration();
  let endCheck: ReturnType<ReplayPlayer["endCheck"]> = "unknown";
  return {
    duration,
    frame(at, view) {
      // WASM에 넘기면 i32로 감기므로(2 ** 32 → 0) 그 전에 제한한다. NaN은 0분
      const minute = Math.max(0, Math.min(duration, Math.floor(at) || 0));
      const f: CoreFrame = JSON.parse(orUnavailable(() => core.frame(minute, view)));
      // hash()는 끝까지 걷는다. 이미 끝에 있을 때만 부른다
      if (minute === duration && endCheck === "unknown") endCheck = core.hash() === r.endHash ? "same" : "different";
      return { ...f, units: f.units.map(toBattleUnit) };
    },
    hash: () => orUnavailable(() => core.hash()),
    endCheck: () => endCheck,
  };
}
