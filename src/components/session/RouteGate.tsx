"use client";

import { Fragment, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { NameStep } from "@/components/account/DisplayName";
import { SignInPanel } from "@/components/account/SignInPanel";
import { gate } from "@/components/session/session";
import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/Button";
import { ko } from "@/messages/ko";
import { accessFor } from "@/routes";

// 보호 라우트를 리디렉션 없이 같은 URL에서 막는다. 보안 경계가 아니다: 권한 검사는 서버가 한다
export function RouteGate({ children }: { children: ReactNode }) {
  const access = accessFor(usePathname());
  const { state } = useSession();
  switch (gate(access, state)) {
    case "wait":
      return <p role="status">{ko.account.checking}</p>;
    case "retry":
      return <SessionRetry />;
    case "signIn":
      return (
        <>
          <h1>{ko.account.signInNeeded}</h1>
          <SignInPanel />
        </>
      );
    case "nameStep":
      return <NameStep />;
  }
  // 보호 화면은 사용자마다 새로 마운트한다. 옛 사용자의 화면 상태와 구독이 남지 않는다
  const key = access === "signedIn" && state.status === "signedIn" ? state.session.userId : "public";
  return (
    <>
      {state.status === "error" && <SessionRetry />}
      <Fragment key={key}>{children}</Fragment>
    </>
  );
}

function SessionRetry() {
  const { load } = useSession();
  return (
    <>
      <p role="alert">{ko.account.sessionFailed}</p>
      <Button onClick={() => void load()}>{ko.account.retry}</Button>
    </>
  );
}
