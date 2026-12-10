import type { Stat } from "@/api/types";
import { Badge } from "@/components/ui/Badge";
import { ko } from "@/messages/ko";
import styles from "./StatValue.module.css";

const t = ko.units;

export function StatValue({ stat }: { stat: Stat<number | string> }) {
  return (
    <>
      <span>{stat.value}</span>{" "}
      {stat.estimated && <Badge tone="warning">{t.estimated}</Badge>}{" "}
      {stat.sources.length === 0 ? (
        <Badge tone="danger">{t.unsourced}</Badge>
      ) : (
        <ul className={styles.sources}>
          {stat.sources.map((c, i) => (
            <li key={i}>
              <Badge tone={`grade${c.grade}`}>
                <abbr title={t.grades[c.grade]}>{c.grade}</abbr>
              </Badge>{" "}
              {c.cite}
              {c.page && `, ${c.page}${t.pageSuffix}`}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
