"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { getGameApi, type MatchId, type SyncResponse } from "@/api";
import { ResultView } from "@/components/result/ResultView";
import { ko } from "@/messages/ko";

const t = ko.result;

// /result?match=<id>. 끝난 전투의 sync 응답(phase: ended)에 실린 결과를 그린다.
export function MatchResult() {
  const matchId = useSearchParams().get("match");
  const [loaded, setLoaded] = useState<{ matchId: string; sync: SyncResponse | "failed" } | null>(null);
  const sync = loaded?.matchId === matchId ? loaded.sync : null; // 다른 전투로 바뀌면 이전 결과를 보이지 않는다(ReplayScreen과 같다)

  useEffect(() => {
    if (!matchId) return;
    let dead = false; // 늦게 온 이전 전투의 응답은 버린다
    getGameApi()
      .sync(matchId as MatchId)
      .then(
        (s) => !dead && setLoaded({ matchId, sync: s }),
        () => !dead && setLoaded({ matchId, sync: "failed" }),
      );
    return () => {
      dead = true;
    };
  }, [matchId]);

  if (!matchId) return <p role="alert">{t.noMatch}</p>;
  if (sync === "failed") return <p role="alert">{t.loadError}</p>;
  if (!sync) return <p>{t.loading}</p>;
  if (sync.phase !== "ended") return <p role="status">{t.notEnded}</p>;
  return <ResultView ended={sync} />;
}
