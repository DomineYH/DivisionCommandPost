import type { GameApi, MatchId, Provider, RoomId, UserId } from "@/api/types";
import { catchUp, refreshAll } from "@/api/fake/battle";
import { makeClient } from "@/api/fake/client";
import type { Clock } from "@/api/fake/clock";
import type { Ctx, Match, RoomState, User } from "@/api/fake/model";
import { Notifier } from "@/api/fake/notifier";
import { deployTimeouts, loadoutTimeout } from "@/api/fake/rooms";

export type Delay = 0 | 1 | 3;

// 메모리 안의 가짜 서버. 스스로 돌지 않고 요청이 올 때 따라잡는다. 타이머는 알림에만 쓴다.
export class FakeServer implements Ctx {
  readonly clock: Clock;
  readonly notifier: Notifier;
  delaySec: number;
  readonly users = new Map<UserId, User>();
  private readonly emailIds = new Map<string, UserId>(); // 소문자 이메일 → ID. 응답에 싣지 않는다
  readonly rooms = new Map<RoomId, RoomState>();
  readonly matches = new Map<MatchId, Match>();
  waiting: { userId: UserId; since: number }[] = [];
  readonly matched = new Map<UserId, MatchId>();
  private seq = 0;
  private flips = 0;

  constructor(o: { clock: Clock; delaySec: number }) {
    this.clock = o.clock;
    this.notifier = new Notifier(o.clock);
    this.delaySec = o.delaySec;
  }

  nextSeq() {
    return ++this.seq;
  }
  nextId(prefix: string) {
    return `${prefix}-${this.nextSeq()}`;
  }
  // 무작위 공방 배정과 자동 매칭의 번갈아 배정. 난수 대신 번갈아 쓴다
  flip() {
    return this.flips++ % 2 === 0;
  }

  user(id: UserId): User {
    let u = this.users.get(id);
    if (!u) {
      u = { id, displayName: null, keys: new Map(), loadouts: [] };
      this.users.set(id, u);
    }
    return u;
  }

  // ID는 이메일과 무관한 발급 순번이다. 방 코드와 전투 시드가 밀리지 않게 nextSeq를 쓰지 않는다
  emailUserId(email: string): UserId {
    const key = email.toLowerCase();
    const id = this.emailIds.get(key) ?? (`user-${this.emailIds.size + 1}` as UserId);
    this.emailIds.set(key, id);
    return id;
  }

  hasKey(userId: UserId, provider: Provider) {
    return this.user(userId).keys.has(provider);
  }

  advance(m: Match, now: number) {
    loadoutTimeout(this, m, now);
    deployTimeouts(this, m, now);
    catchUp(this, m, now);
  }

  // 지연을 바꾸기 전까지의 일은 옛 지연으로 따라잡는다. 이미 대기 중인 명령의 반영 시각은 그대로다.
  // 갱신 경계는 바꾼 순간부터 새로 센다(enemy.asOf와 ageMs가 새 지연과 맞게).
  setDelay(sec: Delay) {
    const now = this.clock.now();
    for (const m of this.matches.values()) this.advance(m, now);
    if (sec !== this.delaySec) for (const m of this.matches.values()) if (m.phase === "battle") refreshAll(m, now);
    this.delaySec = sec;
  }

  // 로그인한 사용자 한 명에 묶인 GameApi. 실제 서비스의 "로그인 토큰을 가진 HTTP 클라이언트"에 해당한다.
  clientFor(userId: UserId | null = null): GameApi {
    return makeClient(this, userId);
  }
}
