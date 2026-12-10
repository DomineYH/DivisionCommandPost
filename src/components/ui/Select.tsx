import type { SelectHTMLAttributes } from "react";
import styles from "./Field.module.css";

type Props = SelectHTMLAttributes<HTMLSelectElement> & { label: string };

export function Select({ label, ...props }: Props) {
  return (
    <label className={styles.field}>
      <span className={styles.label}>{label}</span>
      <select {...props} className={styles.control} />
    </label>
  );
}
