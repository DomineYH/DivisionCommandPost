import type { InputHTMLAttributes } from "react";
import styles from "./Field.module.css";

type Props = InputHTMLAttributes<HTMLInputElement> & { label: string };

export function TextInput({ label, type = "text", ...props }: Props) {
  return (
    <label className={styles.field}>
      <span className={styles.label}>{label}</span>
      <input {...props} type={type} className={styles.control} />
    </label>
  );
}
