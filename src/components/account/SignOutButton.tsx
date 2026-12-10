"use client";

import { useState } from "react";
import { errorText } from "@/components/account/errors";
import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/Button";
import { ko } from "@/messages/ko";
import styles from "./account.module.css";

export function SignOutButton({ onSignedOut }: { onSignedOut?: () => void }) {
  const { signOut } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function click() {
    setBusy(true);
    setError(null);
    try {
      await signOut();
      onSignedOut?.();
    } catch (e) {
      setError(errorText(e, {}));
      setBusy(false);
    }
  }

  return (
    <>
      <Button onClick={click} disabled={busy}>
        {ko.account.signOut}
      </Button>
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </>
  );
}
