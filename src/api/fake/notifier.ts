import type { Unsubscribe } from "@/api/types";
import type { Clock } from "@/api/fake/clock";

// 내용 없는 알림. 콜백은 API 호출 안에서 동기로 불리지 않고 시계의 타이머로만 불린다.
export class Notifier {
  private subs = new Map<string, Set<() => void>>();

  constructor(private clock: Clock) {}

  subscribe(key: string, cb: () => void): Unsubscribe {
    const entry = () => cb();
    const set = this.subs.get(key) ?? new Set();
    set.add(entry);
    this.subs.set(key, set);
    return () => {
      set.delete(entry);
    };
  }

  notify(key: string, delayMs = 0) {
    this.clock.setTimeout(() => {
      const set = this.subs.get(key);
      for (const cb of [...(set ?? [])]) {
        if (!set?.has(cb)) continue;
        try {
          cb();
        } catch {
          // 한 구독자의 실패가 다른 구독자와 서버 상태에 번지지 않게 한다
        }
      }
    }, delayMs);
  }
}
