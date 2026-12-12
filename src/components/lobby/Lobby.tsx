"use client";

import { useState, type FormEvent } from "react";
import { AutoMatch } from "@/components/lobby/AutoMatch";
import { CreateRoom } from "@/components/lobby/CreateRoom";
import { OpenRooms } from "@/components/lobby/OpenRooms";
import { useJoin } from "@/components/lobby/useJoin";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { Tabs } from "@/components/ui/Tabs";
import { TextInput } from "@/components/ui/TextInput";
import { ko } from "@/messages/ko";
import styles from "./lobby.module.css";

const t = ko.lobby;

export function Lobby() {
  return (
    <div className={styles.lobby}>
      <Panel>
        <Tabs
          label={t.tabsLabel}
          items={[
            { id: "create", label: t.tabs.create, panel: <CreateRoom /> },
            { id: "code", label: t.tabs.code, panel: <JoinByCode /> },
            { id: "open", label: t.tabs.open, panel: <OpenRooms /> },
          ]}
        />
      </Panel>
      <AutoMatch />
    </div>
  );
}

// 형식 검사는 서버가 한다: 앞뒤 공백만 뗀다
function JoinByCode() {
  const [code, setCode] = useState("");
  const { join, error, busy } = useJoin();

  function submit(e: FormEvent) {
    e.preventDefault();
    void join(code.trim());
  }

  return (
    <form onSubmit={submit} className={styles.form}>
      <TextInput label={t.code} value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" required />
      <div className={styles.actions}>
        <Button variant="primary" type="submit" disabled={busy}>
          {t.join}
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
