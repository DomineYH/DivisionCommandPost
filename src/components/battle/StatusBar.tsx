import { scoreTotal as total, type BattleMap, type BattleSync, type Speed } from "@/api";
import { gameClock, realMinutesLeft } from "@/components/battle/orders";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ko } from "@/messages/ko";
import styles from "./battle.module.css";

const t = ko.battle;
const SPEEDS: Speed[] = [1, 2, 5, 10];

export type PaceChange = { speed?: Speed; paused?: boolean };
export type Dialog = "setup" | "aiLog";

type Props = {
  sync: BattleSync;
  map: BattleMap;
  link: boolean;
  onPace: (p: PaceChange) => void;
  onRoster: () => void;
  onDialog: (d: Dialog) => void;
  onResign: () => void;
};

// 위 상태바: 시각·날씨·점수·남은 시간·배속, 전투 종류와 연결, 다음 티켓이 채울 창의 버튼.
export function StatusBar({ sync, map, link, onPace, onRoster, onDialog, onResign }: Props) {
  const clock = gameClock(map, sync.gameTime), { speed, paused, fixed } = sync.pace, { mine, enemy } = sync.score, left = sync.remainingMin;
  return (
    <section aria-label={t.status} className={styles.status}>
      <div className={styles.cell}>
        <h1>{t.title}</h1>
        <span>{map.name}</span>
      </div>
      <div className={styles.cell}>
        <strong>{t.clock(clock.day, clock.hhmm)}</strong>
        <span>{sync.night ? t.night : t.day} · {t.sunset(gameClock(map, sync.sunsetAt).hhmm)}</span>
      </div>
      <div className={styles.cell}>
        <strong>{t.weather[sync.weather.kind]} {t.temp(sync.weather.tempC)}</strong>
      </div>
      <div className={styles.score} tabIndex={0} aria-describedby="battle-score-parts">
        <strong>{t.scoreLine(total(mine), total(enemy))}</strong>
        <span>{t.score}</span>
        <div id="battle-score-parts" role="tooltip" className={styles.tip}>
          <div>{t.scoreParts(t.mine, mine.objectives, mine.enemyLosses, mine.bonus)}</div>
          <div>{t.scoreParts(t.enemy, enemy.objectives, enemy.enemyLosses, enemy.bonus)}</div>
        </div>
      </div>
      <div className={styles.cell}>
        <strong>{t.remaining(Math.floor(left / 60), left % 60)}</strong>
        <span>{paused ? t.realPaused : t.realLeft(t.realMin(realMinutesLeft(left, speed)))}</span>
      </div>
      {fixed ? (
        <Badge tone="warning">{t.fixed(speed)}</Badge>
      ) : (
        <div role="group" aria-label={t.pace} className={styles.pace}>
          <Button variant={paused ? "primary" : "secondary"} aria-pressed={paused} aria-label={t.pause} onClick={() => onPace({ paused: !paused })}>
            Ⅱ
          </Button>
          {SPEEDS.map((s) => (
            <Button key={s} variant={!paused && speed === s ? "primary" : "secondary"} aria-pressed={!paused && speed === s} onClick={() => onPace({ speed: s, paused: false })}>
              {t.speed(s)}
            </Button>
          ))}
        </div>
      )}
      <div className={styles.end}>
        <div className={styles.cell}>
          <strong>{ko.lobby.kinds[sync.kind]} · {sync.opponent ? t.opponent(sync.opponent.displayName) : t.vsBuiltin}</strong>
          <span>{!link ? t.reconnecting : sync.opponent?.connected === false ? t.disconnected : t.connected}</span>
        </div>
        <Button onClick={() => onDialog("setup")}>
          {t.commandSetup}: {t.setupModes[sync.command.setup.mode]}
        </Button>
        <Button aria-keyshortcuts={t.rosterKey} onClick={onRoster}>
          {t.roster} <kbd>{t.rosterKey}</kbd>
        </Button>
        <Button onClick={() => onDialog("aiLog")}>{t.aiLog}</Button>
        <Button onClick={onResign}>{t.resign.open}</Button>
      </div>
    </section>
  );
}
