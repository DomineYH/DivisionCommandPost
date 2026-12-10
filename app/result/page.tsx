"use client";

import { Suspense } from "react";
import { MatchResult } from "@/components/result/MatchResult";
import { ko } from "@/messages/ko";

export default function ResultPage() {
  return (
    <>
      <h1>{ko.result.title}</h1>
      <Suspense>
        <MatchResult />
      </Suspense>
    </>
  );
}
