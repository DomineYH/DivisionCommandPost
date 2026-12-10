import { Suspense } from "react";
import { Army } from "@/components/army/Army";
import { ko } from "@/messages/ko";

export default function ArmyPage() {
  return (
    <>
      <h1>{ko.army.title}</h1>
      <Suspense>
        <Army />
      </Suspense>
    </>
  );
}
