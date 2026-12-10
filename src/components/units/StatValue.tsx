import type { Stat } from "@/api/types";
import { ko } from "@/messages/ko";

const t = ko.units;

export function StatValue({ stat }: { stat: Stat<number | string> }) {
  return (
    <>
      <span>{stat.value}</span>{" "}
      {stat.estimated && <mark>{t.estimated}</mark>}{" "}
      {stat.sources.length === 0 ? (
        <span>({t.unsourced})</span>
      ) : (
        <ul>
          {stat.sources.map((c, i) => (
            <li key={i}>
              <abbr title={t.grades[c.grade]}>{c.grade}</abbr> {c.cite}
              {c.page && `, ${c.page}${t.pageSuffix}`}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
