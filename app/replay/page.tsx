import { Suspense } from "react";
import { ReplayScreen } from "@/components/replay/ReplayScreen";
import shell from "@/styles/shell.module.css";

export default function ReplayPage() {
  return (
    <div className={shell.fullWidth}>
      <Suspense>
        <ReplayScreen />
      </Suspense>
    </div>
  );
}
