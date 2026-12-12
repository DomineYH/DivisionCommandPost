import type { ReactNode } from "react";
import styles from "./Toast.module.css";

type Tone = "info" | "success" | "warning" | "danger";

export function Toast({ tone = "info", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <div role="status" className={`${styles.toast} ${styles[tone] ?? ""}`}>
      {children}
    </div>
  );
}
