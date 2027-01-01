"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { getGameApi, type KeyStatus } from "@/api";
import { authLost, errorText } from "@/components/account/errors";
import { features } from "@/components/features";
import { useSession } from "@/components/session/SessionProvider";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { Table } from "@/components/ui/Table";
import { TextInput } from "@/components/ui/TextInput";
import { ko } from "@/messages/ko";
import styles from "./account.module.css";

const t = ko.account.keys;

export function ApiKeysCard() {
  if (features.keys) return <Keys />;
  return (
    <Panel title={t.title}>
      <p>{ko.ui.soon}</p>
    </Panel>
  );
}

function Keys() {
  const [rows, setRows] = useState<KeyStatus[] | null>(null);
  const [failed, setFailed] = useState(false);
  // 변경 뒤에는 매번 서버의 등록 상태를 다시 읽는다
  const reload = useCallback(
    () =>
      getGameApi()
        .keyStatus()
        .then((r) => (setRows(r), setFailed(false)), () => setFailed(true)),
    [],
  );
  useEffect(() => void reload(), [reload]);

  return (
    <Panel title={t.title}>
      {failed && (
        <p role="alert" className={styles.error}>
          {t.loadError}
        </p>
      )}
      {rows === null ? (
        !failed && <p role="status">{t.loading}</p>
      ) : (
        <Table aria-label={t.caption}>
          <tbody>
            {rows.map((r) => (
              <KeyRow key={r.provider} status={r} onChanged={reload} />
            ))}
          </tbody>
        </Table>
      )}
      <p className={styles.note}>{t.note}</p>
    </Panel>
  );
}

// 키 원문은 save()의 지역 변수로만 산다. 상태·props·저장소·오류 표시에 넣지 않는다
function KeyRow({ status, onChanged }: { status: KeyStatus; onChanged: () => Promise<void> }) {
  const name = t.providers[status.provider];
  const { confirm } = useSession();
  const [mode, setMode] = useState<"view" | "edit" | "confirmRemove">("view");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0); // 실패하면 입력 요소를 새로 만든다(실행 취소로 되살아나지 않게)
  const [returned, setReturned] = useState(false); // 편집·확인을 닫으면 초점을 행의 첫 버튼으로

  const open = (m: "edit" | "confirmRemove") => (setMode(m), setError(null));
  const close = () => (setMode("view"), setError(null), setReturned(true));

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = e.currentTarget.querySelector("input")!;
    const key = input.value.trim();
    input.value = "";
    if (!key) return setError(t.empty);
    setBusy(true);
    setError(null);
    try {
      await getGameApi().putKey(status.provider, key);
      await onChanged();
      close();
    } catch (err) {
      if (authLost(err)) void confirm().catch(() => {}); // 세션을 다시 읽는다. 실패해도 오류 문구는 이미 보인다
      setError(errorText(err, { invalid_request: t.invalid }));
      setAttempt((a) => a + 1);
    }
    setBusy(false);
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await getGameApi().deleteKey(status.provider);
      await onChanged();
      close();
    } catch (err) {
      if (authLost(err)) void confirm().catch(() => {});
      setError(errorText(err, {}));
    }
    setBusy(false);
  }

  const message = error && (
    <p role="alert" className={styles.error}>
      {error}
    </p>
  );

  if (mode === "edit")
    return (
      <tr>
        <th scope="row">{name}</th>
        <td colSpan={2}>
          {/* name 없는 입력 + preventDefault: 스크립트가 실패해도 키가 URL에 실리지 않는다 */}
          <form onSubmit={save} className={styles.keyForm}>
            <TextInput
              key={attempt}
              label={`${name} ${t.inputLabel}`}
              type="password"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              maxLength={512}
              autoFocus
              data-1p-ignore
              data-lpignore="true"
              data-bwignore
              data-form-type="other"
            />
            <Button variant="primary" type="submit" disabled={busy}>
              {t.save}
            </Button>
            <Button onClick={close} disabled={busy}>
              {t.cancel}
            </Button>
          </form>
          {message}
        </td>
      </tr>
    );

  return (
    <tr>
      <th scope="row">{name}</th>
      <td>
        {mode === "confirmRemove" ? (
          t.confirmRemove
        ) : status.registered ? (
          <>
            <Badge tone="success">{t.registered}</Badge> · {status.registeredAt?.slice(0, 10)} {t.registeredOn}
          </>
        ) : (
          t.unregistered
        )}
        {message}
      </td>
      <td>
        {mode === "confirmRemove" ? (
          <div className={styles.actions}>
            <Button variant="danger" onClick={remove} disabled={busy} autoFocus>
              {t.remove}
            </Button>
            <Button onClick={close} disabled={busy}>
              {t.cancel}
            </Button>
          </div>
        ) : (
          <div className={styles.actions}>
            <Button onClick={() => open("edit")} autoFocus={returned}>
              {status.registered ? t.replace : t.register}
            </Button>
            {status.registered && <Button onClick={() => open("confirmRemove")}>{t.remove}</Button>}
          </div>
        )}
      </td>
    </tr>
  );
}
