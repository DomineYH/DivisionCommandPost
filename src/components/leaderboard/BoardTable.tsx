import type { Leaderboard } from "@/api";
import { Table } from "@/components/ui/Table";
import { ko } from "@/messages/ko";
import styles from "./Leaderboard.module.css";

const t = ko.leaderboard;
const c = t.columns;

// 받은 순위·포인트를 그대로 그린다. 좁은 화면에서는 부가 열을 접어 이름 아래 한 줄로 보여 준다.
export function BoardTable({ data }: { data: Leaderboard }) {
  if (!data.rows.length) return <p>{t.empty}</p>;
  const ai = data.board === "ai_league";
  return (
    <Table aria-label={t.boards[data.board]}>
      <thead>
        <tr>
          <th scope="col">{c.rank}</th>
          <th scope="col">{c.name}</th>
          <th scope="col">{c.points}</th>
          <th scope="col">{c.record}</th>
          <th scope="col" className={styles.wide}>{c.faction}</th>
          {ai && (
            <>
              <th scope="col" className={styles.wide}>{c.provider}</th>
              <th scope="col" className={styles.wide}>{c.model}</th>
              <th scope="col" className={styles.wide}>{c.effort}</th>
              <th scope="col" className={styles.wide}>{c.avgCalls}</th>
            </>
          )}
        </tr>
      </thead>
      <tbody>
        {data.rows.map((r, i) => {
          const extra = [t.factions[r.mainFaction], ...(r.ai ? [t.providers[r.ai.provider], r.ai.model, t.efforts[r.ai.effort], `${c.avgCalls} ${r.ai.avgCalls}`] : [])];
          return (
            <tr key={i /* 순위도 「탈퇴한 사용자」도 겹친다 */}>
              <td>{r.rank}</td>
              <td>
                {r.displayName}
                <span className={styles.narrow}>{extra.join(" · ")}</span>
              </td>
              <td className={styles.strong}>{r.points}</td>
              <td>{`${r.wins}·${r.draws}·${r.losses}`}</td>
              <td className={styles.wide}>{extra[0]}</td>
              {r.ai && (
                <>
                  <td className={styles.wide}>{extra[1]}</td>
                  <td className={styles.wide}>{extra[2]}</td>
                  <td className={styles.wide}>{extra[3]}</td>
                  <td className={styles.wide}>{r.ai.avgCalls}</td>
                </>
              )}
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
