"use client";

import { useState, type FormEvent } from "react";
import { errorText } from "@/components/account/errors";
import { useSession } from "@/components/session/SessionProvider";
import { ko } from "@/messages/ko";

const t = ko.account.name;

// 첫 로그인 직후 단계. 관문이 공개 화면을 포함한 모든 라우트에서 내용 대신 그린다
export function NameStep() {
  const { signOut } = useSession();
  return (
    <>
      <h1>{t.title}</h1>
      <p>{t.note}</p>
      <DisplayNameForm />
      <button type="button" onClick={() => void signOut()}>
        {ko.account.signOut}
      </button>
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
    <form onSubmit={save}>
      <label>
        {t.label}
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={12} required />
      </label>
      <button type="submit" disabled={busy}>
        {t.save}
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
