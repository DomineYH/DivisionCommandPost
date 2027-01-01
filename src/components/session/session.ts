import type { GameApi, Session, SignInRequest } from "@/api";
import type { Access } from "@/routes";

// 서버 렌더와 첫 클라이언트 렌더는 늘 loading이다(하이드레이션 일치)
// error: 앱이 뜰 때 세션을 읽지 못했다. 다시 읽기(load)를 기다린다
export type SessionState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "signedOut" }
  | { status: "signedIn"; session: Session };

export function gate(access: Access, s: SessionState): "content" | "wait" | "retry" | "signIn" | "nameStep" {
  if (s.status === "signedIn" && s.session.displayName === null) return "nameStep";
  if (access === "public" || s.status === "signedIn") return "content";
  return s.status === "loading" ? "wait" : s.status === "error" ? "retry" : "signIn";
}

const toState = (s: Session | null): SessionState => (s ? { status: "signedIn", session: s } : { status: "signedOut" });

export type SessionActions = ReturnType<typeof sessionActions>;

// 행동마다 세대를 올리고 마지막 행동의 응답만 반영한다. 늦게 끝난 옛 요청이 새 사용자·로그아웃을 덮어쓰지 않는다.
// 실패는 ApiError 그대로 던진다.
export function sessionActions(api: () => GameApi, set: (s: SessionState) => void) {
  let gen = 0;
  const latest = async <T>(call: () => Promise<T>, next: (r: T) => SessionState | null, failed?: SessionState) => {
    const g = ++gen;
    let r: T;
    try {
      r = await call();
    } catch (e) {
      if (g === gen && failed) set(failed);
      throw e;
    }
    const s = next(r);
    if (g === gen && s) set(s);
    return r;
  };
  return {
    // 앱이 뜰 때와 "다시 확인"에서 읽는다. 실패하면 error 상태로 두고 던지지 않는다
    load: async () => {
      set({ status: "loading" });
      await latest(() => api().session(), toState, { status: "error" }).catch(() => {});
    },
    // 이메일 링크를 연 뒤 "계속"에서 다시 읽는다
    confirm: async () => (await latest(() => api().session(), toState)) !== null,
    signIn: async (req: SignInRequest) =>
      (await latest(() => api().signIn(req), (r) => (r.status === "signed_in" ? toState(r.session) : null))).status,
    signOut: () => latest(() => api().signOut(), () => ({ status: "signedOut" })),
    withdraw: () => latest(() => api().withdraw(), () => ({ status: "signedOut" })),
    setDisplayName: async (name: string) => void (await latest(() => api().setDisplayName(name), toState)),
  };
}
