import type { Stat } from "@/api/types";
import { Badge } from "@/components/ui/Badge";
import { ko } from "@/messages/ko";
import styles from "./StatValue.module.css";

const t = ko.units;

export function StatValue({ stat }: { stat: Stat<number | string> }) {
  // 서로 다른 조사 기록이 같은 쪽을 가리키면 같은 줄이 되풀이된다
  const sources = stat.sources.filter(
    (c, i, all) => all.findIndex((o) => o.grade === c.grade && o.cite === c.cite && o.page === c.page) === i,
  );
  return (
    <>
      <span>{stat.value}</span>{" "}
      {stat.estimated && <Badge tone="warning">{t.estimated}</Badge>}{" "}
      {stat.rule ? (
        <>
          <Badge>{t.ruled}</Badge> <span className={styles.reason}>{t.ruleReasons[stat.rule]}</span>
        </>
      ) : sources.length === 0 ? (
        <Badge tone="danger">{t.unsourced}</Badge>
      ) : (
        <ul className={styles.sources}>
          {sources.map((c, i) => (
            <li key={i}>
              <Badge tone={`grade${c.grade}`}>
                <abbr title={t.grades[c.grade]}>{c.grade}</abbr>
              </Badge>{" "}
              {c.cite}
              {c.page && `, ${c.page}`}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
