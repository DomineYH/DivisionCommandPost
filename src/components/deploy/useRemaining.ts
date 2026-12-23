import { useEffect, useState } from "react";
import { expiryPollDelay } from "@/components/deploy/deploy";

// at에 받은 남은 시간. 표시만 지역 타이머이고, 0이 되면 다시 읽어 서버가 넘긴 단계를 받는다. null이면 제한 시간이 없다
export function useRemaining(remainingMs: number | null, at: number, refresh: () => void): number | null {
  const [now, setNow] = useState(at);
  const left = remainingMs === null ? null : remainingMs - (now - at);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [at]);
  const expired = left !== null && left <= 0;
  useEffect(() => {
    if (!expired) return;
    let n = 0, timer = setTimeout(function poll() {
      refresh();
      timer = setTimeout(poll, expiryPollDelay(++n));
    }, expiryPollDelay(0));
    return () => clearTimeout(timer);
  }, [expired, refresh]);
  return left;
}
