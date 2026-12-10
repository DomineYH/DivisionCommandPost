"use client";

import { useState, type FormEvent } from "react";
import { usePathname, useRouter } from "next/navigation";
import type { ApiErrorCode } from "@/api";
import { errorText } from "@/components/account/errors";
import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { TextInput } from "@/components/ui/TextInput";
import { ko } from "@/messages/ko";
import styles from "./account.module.css";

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

  const message = error && (
    <p role="alert" className={styles.error}>
      {error}
    </p>
  );

  if (sentTo !== null)
    return (
      <div className={styles.box}>
        <Panel title={t.sentTitle}>
          <p>
            {t.sentTo} <strong>{sentTo}</strong>
          </p>
          <p className={styles.note}>{t.sentNote}</p>
          <div className={styles.actions}>
            <Button variant="primary" onClick={confirmed} disabled={busy}>
              {t.confirm}
            </Button>
            <Button onClick={() => (setSentTo(null), setError(null))} disabled={busy}>
              {t.otherEmail}
            </Button>
          </div>
          {message}
        </Panel>
      </div>
    );

  return (
    <div className={styles.box}>
      <Panel title={t.title}>
        <div className={styles.form}>
          <Button variant="primary" onClick={google} disabled={busy}>
            {t.google}
          </Button>
          <p className={styles.or}>{t.or}</p>
          {/* 형식 검사는 서버가 한다: 브라우저 기본 검사를 끈다 */}
          <form onSubmit={sendLink} noValidate className={styles.form}>
            <TextInput
              label={t.email}
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Button type="submit" disabled={busy}>
              {t.emailSubmit}
            </Button>
          </form>
          {message}
          <p className={styles.note}>{t.firstTime}</p>
        </div>
      </Panel>
    </div>
  );
}
