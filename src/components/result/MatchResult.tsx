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
  const [sync, setSync] = useState<SyncResponse | "failed" | null>(null);

  useEffect(() => {
    if (matchId) getGameApi().sync(matchId as MatchId).then(setSync, () => setSync("failed"));
  }, [matchId]);

  if (!matchId) return <p role="alert">{t.noMatch}</p>;
  if (sync === "failed") return <p role="alert">{t.loadError}</p>;
  if (!sync) return <p>{t.loading}</p>;
  if (sync.phase !== "ended") return <p role="status">{t.notEnded}</p>;
  return <ResultView ended={sync} />;
}
