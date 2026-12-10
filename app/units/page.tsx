"use client";

import { Suspense } from "react";
import { UnitCodex } from "@/components/units/UnitCodex";
import { ko } from "@/messages/ko";

export default function UnitsPage() {
  return (
    <>
      <h1>{ko.units.title}</h1>
      <Suspense>
        <UnitCodex />
      </Suspense>
    </>
  );
}
