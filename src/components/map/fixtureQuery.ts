import type { MapMode } from "@/components/map/scene";

// /battle?fixture=N(&night=1&mode=…): 렌더러 측정·스크린숏용 고정 자료. /dev/ui와 같이 운영에서는 DEV_UI=1일 때만.
export const FIXTURE_MAX = 1000;
const MODES: readonly MapMode[] = ["select", "move", "attack", "fire", "patrol"];

export type FixtureQuery = { n: number; night: boolean; mode: MapMode };
type Search = Record<string, string | string[] | undefined>;

export function fixtureQuery(q: Search, env: { NODE_ENV?: string; DEV_UI?: string }): FixtureQuery | null {
  if (env.NODE_ENV === "production" && env.DEV_UI !== "1") return null;
  const n = Number(q.fixture);
  if (!q.fixture || !Number.isInteger(n) || n < 1 || n > FIXTURE_MAX) return null;
  const mode = MODES.find((m) => m === q.mode) ?? "select";
  return { n, night: q.night === "1", mode };
}
