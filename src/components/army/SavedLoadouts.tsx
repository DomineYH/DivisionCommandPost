"use client";

import { useEffect, useState } from "react";
import { getGameApi, type Faction, type LoadoutLine, type SavedLoadout, type FactionId } from "@/api";
import { armyError } from "@/components/army/rules";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { TextInput } from "@/components/ui/TextInput";
import { Toast } from "@/components/ui/Toast";
import { ko } from "@/messages/ko";
import styles from "./army.module.css";

const t = ko.army.saved;

// 저장한 편성은 사용자 것이라 서버가 가진다(OR-2). 불러오면 진영과 부대를 함께 바꾼다
export function SavedLoadouts({ factions, draft, onLoad }: { factions: Faction[]; draft: { faction: FactionId; units: LoadoutLine[] }; onLoad: (s: SavedLoadout) => void }) {
  const [saved, setSaved] = useState<SavedLoadout[]>([]);
  const [pick, setPick] = useState("");
  const [name, setName] = useState("");
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    getGameApi().savedLoadouts().then((s) => live && setSaved(s), (e) => live && setNotice({ ok: false, text: armyError(e) }));
    return () => {
      live = false;
    };
  }, []);

  const current = saved.find((s) => s.id === pick) ?? saved[0];

  async function save() {
    setNotice(null);
    try {
      const s = await getGameApi().saveLoadout({ name: name.trim(), ...draft });
      setSaved((list) => [...list, s]);
      setPick(s.id);
      setName("");
      setNotice({ ok: true, text: t.savedToast });
    } catch (e) {
      setNotice({ ok: false, text: armyError(e) });
    }
  }

  return (
    <div className={styles.saved}>
      <h3>{t.title}</h3>
      {saved.length === 0 ? (
        <p className={styles.note}>{t.none}</p>
      ) : (
        <div className={styles.row}>
          <Select label={t.pick} value={current?.id} onChange={(e) => setPick(e.target.value)}>
            {saved.map((s) => (
              <option key={s.id} value={s.id}>
                {t.option(s.name, factions.find((f) => f.id === s.faction)?.name ?? s.faction)}
              </option>
            ))}
          </Select>
          <Button onClick={() => current && onLoad(current)}>{t.load}</Button>
        </div>
      )}
      <div className={styles.row}>
        <TextInput label={t.name} value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
        <Button disabled={!name.trim()} onClick={() => void save()}>
          {t.save}
        </Button>
      </div>
      {notice && <Toast tone={notice.ok ? "success" : "warning"}>{notice.text}</Toast>}
    </div>
  );
}
