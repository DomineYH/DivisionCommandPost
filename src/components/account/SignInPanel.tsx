"use client";

import { useState, type FormEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { ApiErrorCode } from "@/api";
import { errorText } from "@/components/account/errors";
import { useSession } from "@/components/session/SessionProvider";
import { ko } from "@/messages/ko";

const t = ko.account.signIn;

export function SignInPanel() {
  const { signIn, confirm } = useSession();
  const router = useRouter();
  const pathname = usePathname();
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // signedIn이 되면 이 패널은 사라진다. 첫 화면에서 로그인했으면 로비로, 다른 주소면 그 자리에 그대로
  async function run(step: () => Promise<boolean>, known: Partial<Record<ApiErrorCode, string>> = {}) {
    setBusy(true);
    setError(null);
    try {
      if (await step()) {
        if (pathname === "/") router.push("/lobby");
        return;
      }
    } catch (e) {
      setError(errorText(e, known));
    }
    setBusy(false);
  }

  const google = () => run(async () => (await signIn({ method: "google" })) === "signed_in");

  function sendLink(e: FormEvent) {
    e.preventDefault();
    const address = email.trim();
    void run(async () => {
      const status = await signIn({ method: "email", email: address });
      if (status === "pending") setSentTo(address);
      return status === "signed_in";
    }, { invalid_request: t.emailInvalid });
  }

  const confirmed = () =>
    run(async () => {
      const ok = await confirm();
      if (!ok) setError(t.notConfirmed);
      return ok;
    });

  const message = error && <p role="alert">{error}</p>;

  if (sentTo !== null)
    return (
      <section aria-labelledby="sign-in-title">
        <h2 id="sign-in-title">{t.sentTitle}</h2>
        <p>
          {t.sentTo} <strong>{sentTo}</strong>
        </p>
        <p>{t.sentNote}</p>
        <button type="button" onClick={confirmed} disabled={busy}>
          {t.confirm}
        </button>
        <button type="button" onClick={() => (setSentTo(null), setError(null))} disabled={busy}>
          {t.otherEmail}
        </button>
        {message}
      </section>
    );

  return (
    <section aria-labelledby="sign-in-title">
      <h2 id="sign-in-title">{t.title}</h2>
      <button type="button" onClick={google} disabled={busy}>
        {t.google}
      </button>
      <p>{t.or}</p>
      {/* 형식 검사는 서버가 한다: 브라우저 기본 검사를 끈다 */}
      <form onSubmit={sendLink} noValidate>
        <label>
          {t.email}
          <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <button type="submit" disabled={busy}>
          {t.emailSubmit}
        </button>
      </form>
      {message}
      <p>{t.firstTime}</p>
    </section>
  );
}
