import { BattleScreen } from "@/components/map/BattleScreen";
import { fixtureQuery } from "@/components/map/fixtureQuery";
import shell from "@/styles/shell.module.css";

// DEV_UI는 빌드 때가 아니라 요청 때 읽는다(/dev/ui와 같다)
export const dynamic = "force-dynamic";

export default async function BattlePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const fixture = fixtureQuery(await searchParams, process.env);
  return (
    <div className={shell.fullWidth}>
      <BattleScreen fixture={fixture} />
    </div>
  );
}
