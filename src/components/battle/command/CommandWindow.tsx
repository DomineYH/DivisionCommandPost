"use client";

import { useEffect, useState } from "react";
import { getGameApi, type AiModelOption, type BattleMap, type BattleSync, type UnitId } from "@/api";
import { AiLogTab } from "@/components/battle/command/AiLogTab";
import { SetupTab } from "@/components/battle/command/SetupTab";
import type { SetupBox } from "@/components/battle/command/setupBox";
import type { Dialog } from "@/components/battle/StatusBar";
import tabs from "@/components/ui/Tabs.module.css";
import { ko } from "@/messages/ko";
import styles from "../battle.module.css";

const t = ko.battle.window;
const TABS: Dialog[] = ["setup", "aiLog"];
const LABEL: Record<Dialog, string> = { setup: ko.battle.commandSetup, aiLog: ko.battle.aiLog };

// 지휘 방식 창의 본문: 탭 둘. 열린 탭은 전투 화면(BattleView)의 dialog가 갖는다
type Props = { sync: BattleSync; map: BattleMap; tab: Dialog; onTab: (d: Dialog) => void; selection: UnitId[]; setups: SetupBox };

export function CommandWindow({ sync, map, tab, onTab, selection, setups }: Props) {
  const [models, setModels] = useState<AiModelOption[] | null | "error">(null);
  useEffect(() => {
    getGameApi().aiModels().then(setModels, () => setModels("error"));
  }, []);

  const go = (d: Dialog) => {
    onTab(d);
    document.getElementById(`command-tab-${d}`)?.focus();
  };

  return (
    <div className={styles.window}>
      {sync.pace.fixed ? <p className={styles.band}>{t.band}</p> : <p className={styles.dim}>{t.paused}</p>}
      <div role="tablist" aria-label={t.tabs} className={tabs.list}>
        {TABS.map((d) => (
          <button
            key={d}
            type="button"
            role="tab"
            id={`command-tab-${d}`}
            aria-selected={tab === d}
            aria-controls="command-panel"
            tabIndex={tab === d ? 0 : -1}
            className={tabs.tab}
            onClick={() => onTab(d)}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              go(d === "setup" ? "aiLog" : "setup");
            }}
          >
            {LABEL[d]}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="command-panel" aria-labelledby={`command-tab-${tab}`}>
        {models === "error" ? (
          <p role="alert">{t.loadError}</p>
        ) : !models ? (
          <p role="status">{t.loading}</p>
        ) : tab === "setup" ? (
          <SetupTab sync={sync} models={models} setups={setups} />
        ) : (
          <AiLogTab sync={sync} map={map} models={models} selection={selection} />
        )}
      </div>
    </div>
  );
}
