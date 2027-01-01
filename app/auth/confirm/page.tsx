"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { errorText } from "@/components/account/errors";
import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/Button";
import { ko } from "@/messages/ko";

const t = ko.confirm;

// 메일의 링크가 여는 화면(ADR 0002 2.1). 값은 주소에서 바로 지우고, 단추를 눌러야 쓴다: 링크를 미리 열어 보는 메일 검사기가 써 버리지 않게
export default function ConfirmPage() {
  const { signIn } = useSession();
  const router = useRouter();
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const given = new URLSearchParams(window.location.hash.slice(1)).get("token_hash");
    if (!given) return; // 다시 돈 effect는 이미 옮긴 값을 지우지 않는다
    window.history.replaceState(null, "", window.location.pathname);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 주소는 브라우저에만 있다
    setToken(given);
  }, []);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      await signIn({ method: "link", token: token! });
      router.replace("/lobby");
    } catch (e) {
      setError(errorText(e, { invalid_request: t.used }));
      setBusy(false);
    }
  }

  return (
    <>
      <h1>{t.title}</h1>
      <p>{token === null ? t.used : t.note}</p>
      {token !== null && (
        <Button variant="primary" onClick={confirm} disabled={busy}>
          {t.submit}
        </Button>
      )}
      {error && <p role="alert">{error}</p>}
      <p>
        <Link href="/">{t.toHome}</Link>
      </p>
    </>
  );
}
