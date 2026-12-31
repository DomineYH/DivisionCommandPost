import Link from "next/link";
import { scoreTotal as total, type EndedSync, type MatchKind, type Verdict } from "@/api";
import { BOARD_OF } from "@/components/lobby/rules";
import { Badge } from "@/components/ui/Badge";
import button from "@/components/ui/Button.module.css";
import { Panel } from "@/components/ui/Panel";
import { Table } from "@/components/ui/Table";
import { ko } from "@/messages/ko";
import styles from "./ResultView.module.css";

const t = ko.result;
const VERDICTS: Verdict[] = ["decisive_loss", "loss", "draw", "win", "decisive_win"];
const boardOf = (kind: MatchKind) => {
  const board = BOARD_OF[kind];
  return board ? t.board(ko.leaderboard.boards[board]) : ko.lobby.noBoard;
};
const rank = (r: number | null) => (r === null ? t.unranked : `${r}${t.rankSuffix}`);

// 끝난 전투의 sync 응답을 그대로 그린다. 판정·포인트·순위는 서버가 정한 값이다.
export function ResultView({ ended }: { ended: EndedSync }) {
  const { result: r, matchId } = ended;
  const s = r.standing;
  if (r.endReason === "void")
    return (
      <>
        <p className={styles.meta}>
          {ended.opponent?.displayName ?? t.builtinOpponent} · {ko.lobby.kinds[ended.kind]}
        </p>
        <Panel>
          <p className={styles.verdict}>{t.endReasons.void}</p>
          <p>{r.voidReason === "version" ? t.voidVersion : t.voidReason}</p>
          <p className={styles.note}>{t.voidNote}</p>
          <p className={styles.actions}>
            <Link href="/lobby" className={`${button.button} ${button.primary}`}>
              {t.toLobby}
            </Link>
          </p>
        </Panel>
      </>
    );
  return (
    <>
      <p className={styles.meta}>
        {ended.opponent?.displayName ?? t.builtinOpponent} · {ko.lobby.kinds[ended.kind]} · {boardOf(ended.kind)} · {t.endReasons[r.endReason]}
      </p>
      <div className={styles.grid}>
        <div className={styles.column}>
          <Panel>
            <p className={styles.score}>
              <span>
                {t.me} <strong>{total(r.score.mine)}</strong>
              </span>
              <span aria-hidden>:</span>
              <span>
                {t.opponent} <strong>{total(r.score.enemy)}</strong>
              </span>
            </p>
            <p className={styles.verdict}>{t.verdicts[r.verdict]}</p>
            <ol className={styles.scale} aria-label={t.verdictScale}>
              {VERDICTS.map((v) => (
                <li key={v} aria-current={v === r.verdict ? "true" : undefined}>
                  {t.verdicts[v]}
                  <small>{t.verdictRanges[v]}</small>
                </li>
              ))}
            </ol>
            <p className={styles.note}>{t.formula}</p>
          </Panel>
          <Panel title={t.breakdown}>
            <Table>
              <thead>
                <tr>
                  <th scope="col">{t.item}</th>
                  <th scope="col">{t.me}</th>
                  <th scope="col">{t.opponent}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th scope="row">{t.objectives}</th>
                  <td>{r.score.mine.objectives}</td>
                  <td>{r.score.enemy.objectives}</td>
                </tr>
                <tr>
                  <th scope="row">{t.enemyLosses}</th>
                  <td>{r.score.mine.enemyLosses}</td>
                  <td>{r.score.enemy.enemyLosses}</td>
                </tr>
                {(r.score.mine.bonus !== 0 || r.score.enemy.bonus !== 0) && (
                  <tr>
                    <th scope="row">{t.bonus}</th>
                    <td>{r.score.mine.bonus}</td>
                    <td>{r.score.enemy.bonus}</td>
                  </tr>
                )}
                <tr>
                  <th scope="row">{t.total}</th>
                  <td>{total(r.score.mine)}</td>
                  <td>{total(r.score.enemy)}</td>
                </tr>
              </tbody>
            </Table>
          </Panel>
        </div>
        <div className={styles.column}>
          <Panel title={t.losses}>
            <Table>
              <thead>
                <tr>
                  <th scope="col" />
                  <th scope="col">{t.strengthLost}</th>
                  <th scope="col">{t.unitsDestroyed}</th>
                </tr>
              </thead>
              <tbody>
                {(["mine", "enemy"] as const).map((k) => (
                  <tr key={k}>
                    <th scope="row">{k === "mine" ? t.me : t.opponent}</th>
                    <td>{r.losses[k].strengthLost.toLocaleString("ko-KR")}</td>
                    <td>{r.losses[k].unitsDestroyed}</td>
                  </tr>
                ))}
              </tbody>
            </Table>
          </Panel>
          <Panel title={t.standing}>
            {s ? (
              <>
                <p className={styles.points}>+{s.pointsGained}</p>
                <dl className={styles.facts}>
                  <dt>{ko.leaderboard.board}</dt>
                  <dd>{ko.leaderboard.boards[s.board]}</dd>
                  <dt>{t.points}</dt>
                  <dd>+{s.pointsGained}</dd>
                  <dt>{t.rank}</dt>
                  <dd>
                    {rank(s.rankBefore)} → {rank(s.rankAfter)}
                  </dd>
                </dl>
                {!s.counted && (
                  <p>
                    <Badge tone="warning">{t.notCounted}</Badge> {t.notCountedNote}
                  </p>
                )}
              </>
            ) : (
              <p>{t.notRanked}</p>
            )}
          </Panel>
          <p className={styles.actions}>
            <Link href={`/replay?match=${encodeURIComponent(matchId)}`} className={`${button.button} ${button.primary}`}>
              {t.replay}
            </Link>
            <Link href="/leaderboard" className={`${button.button} ${styles.secondary}`}>
              {t.toLeaderboard}
            </Link>
            <Link href="/lobby" className={`${button.button} ${styles.secondary}`}>
              {t.toLobby}
            </Link>
          </p>
        </div>
      </div>
    </>
  );
}
