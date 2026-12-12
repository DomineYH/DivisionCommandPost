import type { MatchId } from "@/api";
import { BattleView } from "@/components/battle/BattleView";
import { MatchScreen } from "@/components/deploy/DeployScreen";
import { BattleScreen } from "@/components/map/BattleScreen";
import { fixtureQuery } from "@/components/map/fixtureQuery";
import shell from "@/styles/shell.module.css";

const DEMO = "demo" as MatchId; // 경기 없이 열면 개발 서버의 1인 대전 데모 경기

// DEV_UI는 빌드 때가 아니라 요청 때 읽는다(/dev/ui와 같다)
export const dynamic = "force-dynamic";

export default async function BattlePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams;
  const fixture = fixtureQuery(q, process.env);
  return (
    <div className={shell.fullWidth}>
      {fixture ? (
        <BattleScreen fixture={fixture} />
      ) : typeof q.match === "string" ? (
        <MatchScreen key={q.match} matchId={q.match as MatchId} />
      ) : (
        <BattleView matchId={DEMO} />
      )}
    </div>
  );
}
