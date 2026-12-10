import { useId, type ReactNode } from "react";
import styles from "./Panel.module.css";

// 제목이 있으면 그 제목을 이름으로 가진 영역(region)이 된다.
export function Panel({ title, children }: { title?: string; children: ReactNode }) {
  const titleId = useId();
  return (
    <section className={styles.panel} aria-labelledby={title ? titleId : undefined}>
      {title && <h2 id={titleId}>{title}</h2>}
      {children}
    </section>
  );
}
