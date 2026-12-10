import type { TableHTMLAttributes } from "react";
import styles from "./Table.module.css";

export function Table(props: TableHTMLAttributes<HTMLTableElement>) {
  return <table {...props} className={styles.table} />;
}
