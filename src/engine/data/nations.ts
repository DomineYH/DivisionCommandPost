import type { Nation, NationId, UnitItem } from "../types";
import raw from "../../../docs/research/data/nations.json";

// 데모 편제표 그대로(scripts/extract-demo-data.mjs). 항목 순서는 본부가 맨 앞이다.
export const NATIONS = raw as Record<NationId, Nation>;
export const itemOf = (nation: NationId, id: string): UnitItem => {
  const it = NATIONS[nation].items.find((x) => x.id === id);
  if (!it) throw new Error(`편제 항목이 없다: ${nation}/${id}`);
  return it;
};
