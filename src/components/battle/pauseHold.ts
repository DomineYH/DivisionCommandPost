import { useEffect, useEffectEvent } from "react";

// 모달이 열린 동안 1인 대전을 멈춘다: 열 때 배속 고정이 아니고 이미 멈춰 있지 않으면 멈추고,
// 닫거나 화면이 내려가면 내가 멈춘 때만 다시 돌린다.
// 소유자는 한 번에 하나다(모달은 showModal()로 바깥을 막아 겹치지 않는다). 겹치게 되면 멈춤 소유를 한 곳으로 모은다.
export function usePauseHold(active: boolean, pace: { paused: boolean; fixed: boolean }, setPaused: (paused: boolean) => void) {
  const hold = useEffectEvent(() => {
    if (pace.fixed || pace.paused) return false;
    setPaused(true);
    return true;
  });
  const release = useEffectEvent(() => setPaused(false));
  useEffect(() => {
    if (!active) return;
    const resume = hold();
    return () => {
      if (resume) release();
    };
  }, [active]);
}
