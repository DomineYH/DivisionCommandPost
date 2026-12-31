"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { getGameApi, type MapSummary, type MatchKind, type RoomSettings } from "@/api";
import { features } from "@/components/features";
import { BOARD_OF, DEFAULT_CREDITS, DEFAULT_SPEED, KINDS, boardText, capacity, creditsFor, lobbyError, soloPath, speedsFor, thenIfStillHere } from "@/components/lobby/rules";
import { Button } from "@/components/ui/Button";
import { Select } from "@/components/ui/Select";
import { ko } from "@/messages/ko";
import styles from "./lobby.module.css";

const t = ko.lobby;
const SEASONS = Object.keys(t.seasons) as RoomSettings["season"][];
const SIDES = Object.keys(t.sideOptions) as RoomSettings["sides"][];

export const FIRST_KIND = features.kinds[0];

export function Kinds({ value, onPick }: { value: MatchKind; onPick: (kind: MatchKind) => void }) {
  return (
    <fieldset className={styles.kinds}>
      <legend>{t.kind}</legend>
      {KINDS.map((kind) => {
        const on = features.kinds.includes(kind);
        return (
          <label key={kind} className={styles.kind}>
            <input type="radio" name="kind" value={kind} checked={value === kind} disabled={!on} onChange={() => onPick(kind)} />
            <strong>{t.kinds[kind]}</strong>
            <span className={styles.note}>{t.kindNotes[kind]}</span>
            <span className={BOARD_OF[kind] ? styles.board : styles.note}>{boardText(kind)}</span>
            {!on && <span>{ko.ui.soon}</span>}
          </label>
        );
      })}
    </fieldset>
  );
}

export function CreateRoom() {
  const router = useRouter();
  const [maps, setMaps] = useState<MapSummary[] | null>(null);
  const [form, setForm] = useState<Omit<RoomSettings, "mapId"> & { mapId: string }>({
    kind: FIRST_KIND,
    mapId: "",
    season: "summer",
    speed: DEFAULT_SPEED,
    credits: DEFAULT_CREDITS,
    sides: "random",
    public: true,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    getGameApi()
      .maps()
      .then((list) => {
        if (!live) return;
        setMaps(list);
        setForm((f) => ({ ...f, mapId: f.mapId || list[0].id }));
      }, (e) => live && setError(lobbyError(e)));
    return () => {
      live = false;
    };
  }, []);

  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const pickKind = (kind: MatchKind) =>
    setForm((f) => ({
      ...f,
      kind,
      speed: speedsFor(kind).includes(f.speed) ? f.speed : DEFAULT_SPEED,
      credits: creditsFor(kind).includes(f.credits) ? f.credits : DEFAULT_CREDITS,
    }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // 1인 방에는 남이 들어올 수 없으니 공개 대기실에 올리지 않는다
      const open = form.public && capacity(form.kind) > 1;
      const req = { ...form, mapId: form.mapId as RoomSettings["mapId"], public: open };
      const api = getGameApi();
      const made = features.rooms ? api.createRoom(req).then((room) => `/lobby/room/${room.id}`) : soloPath(api, req);
      await thenIfStillHere(made, (path) => router.push(path));
    } catch (err) {
      setError(lobbyError(err));
      setBusy(false);
    }
  }

  if (!maps) return error ? <p role="alert" className={styles.error}>{error}</p> : <p>{t.loading}</p>;

  return (
    <form onSubmit={submit} className={styles.form}>
      <Kinds value={form.kind} onPick={pickKind} />
      <p aria-live="polite" className={styles.board}>
        {t.kinds[form.kind]} · {boardText(form.kind)}
      </p>
      <div className={styles.fields}>
        <Select label={t.map} value={form.mapId} onChange={(e) => set("mapId", e.target.value)}>
          {maps.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
        <Select label={t.season} value={form.season} onChange={(e) => set("season", e.target.value as RoomSettings["season"])}>
          {SEASONS.map((s) => (
            <option key={s} value={s}>
              {t.seasons[s]}
            </option>
          ))}
        </Select>
        <Select label={t.speed} value={form.speed} onChange={(e) => set("speed", Number(e.target.value) as RoomSettings["speed"])}>
          {speedsFor(form.kind).map((s) => (
            <option key={s} value={s}>
              ×{s}
              {s === DEFAULT_SPEED ? ` (${t.speedDefault})` : ""}
            </option>
          ))}
        </Select>
        <Select label={t.credits} value={form.credits} onChange={(e) => set("credits", Number(e.target.value) as RoomSettings["credits"])}>
          {creditsFor(form.kind).map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
        <Select label={t.sides} value={form.sides} onChange={(e) => set("sides", e.target.value as RoomSettings["sides"])}>
          {SIDES.map((s) => (
            <option key={s} value={s}>
              {t.sideOptions[s]}
            </option>
          ))}
        </Select>
      </div>
      <p className={styles.note}>{t.speedNote}</p>
      {capacity(form.kind) > 1 && (
        <label className={styles.check}>
          <input type="checkbox" checked={form.public} onChange={(e) => set("public", e.target.checked)} />
          {t.public}
        </label>
      )}
      <div className={styles.actions}>
        <Button variant="primary" type="submit" disabled={busy}>
          {t.create}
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
