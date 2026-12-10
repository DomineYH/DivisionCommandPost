"use client";

import { useState, type FormEvent } from "react";
import { errorText } from "@/components/account/errors";
import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { TextInput } from "@/components/ui/TextInput";
import { ko } from "@/messages/ko";
import styles from "./account.module.css";

const t = ko.account.name;

// 첫 로그인 직후 단계. 관문이 공개 화면을 포함한 모든 라우트에서 내용 대신 그린다
export function NameStep() {
  const { signOut } = useSession();
  return (
    <>
      <h1>{t.title}</h1>
      <div className={styles.box}>
        <Panel>
          <p className={styles.note}>{t.note}</p>
          <DisplayNameForm />
        </Panel>
      </div>
      <p>
        <Button onClick={() => void signOut()}>{ko.account.signOut}</Button>
      </p>
    </>
  );
}

// 길이·중복 검사는 서버가 한다. 화면은 앞뒤 공백만 뗀다
export function DisplayNameForm() {
  const { setDisplayName } = useSession();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await setDisplayName(name.trim());
    } catch (err) {
      setError(errorText(err, { name_invalid: t.invalid, name_taken: t.taken }));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={save} className={styles.form}>
      <TextInput label={t.label} value={name} onChange={(e) => setName(e.target.value)} maxLength={12} required />
      <div className={styles.actions}>
        <Button variant="primary" type="submit" disabled={busy}>
          {t.save}
        </Button>
      </div>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </form>
  );
}
