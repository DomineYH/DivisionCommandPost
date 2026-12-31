"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { getGameApi } from "@/api";
import { sessionActions, type SessionActions, type SessionState } from "@/components/session/session";

const SessionContext = createContext<(SessionActions & { state: SessionState }) | null>(null);

// 세션의 단일 소유자. 화면은 useSession()으로만 로그인 상태를 읽고 바꾼다(api.session()·signIn() 등을 직접 부르지 않는다)
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ status: "loading" });
  const [actions] = useState(() => sessionActions(getGameApi, setState));
  // 앱이 뜰 때 한 번만 읽는다. 가짜 session()은 이메일 대기를 확정하므로 그 뒤에는 사용자의 행동으로만 읽는다
  useEffect(() => {
    void actions.load();
    return getGameApi().onNotify({ kind: "session" }, () => void actions.load());
  }, [actions]);
  const value = useMemo(() => ({ state, ...actions }), [state, actions]);
  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession() {
  const v = useContext(SessionContext);
  if (!v) throw new Error("useSession()은 SessionProvider 안에서 쓴다");
  return v;
}
