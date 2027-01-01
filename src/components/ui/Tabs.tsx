"use client";

import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import styles from "./Tabs.module.css";

type Tab = { id: string; label: string; panel: ReactNode; disabled?: boolean };

export function Tabs({ label, items }: { label: string; items: readonly Tab[] }) {
  const [current, setCurrent] = useState(items[0].id);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const base = useId();
  const active = items.find((t) => t.id === current) ?? items[0];

  function onKeyDown(e: KeyboardEvent, i: number) {
    const on = items.flatMap((t, j) => (t.disabled ? [] : [j])), n = on.length, at = on.indexOf(i);
    const next = { ArrowRight: on[(at + 1) % n], ArrowLeft: on[(at - 1 + n) % n], Home: on[0], End: on[n - 1] }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    setCurrent(items[next].id);
    tabs.current[next]?.focus();
  }

  return (
    <div>
      <div role="tablist" aria-label={label} className={styles.list}>
        {items.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${base}-${t.id}`}
            aria-selected={t.id === active.id}
            aria-controls={`${base}-panel`}
            tabIndex={t.id === active.id ? 0 : -1}
            className={styles.tab}
            disabled={t.disabled}
            onClick={() => setCurrent(t.id)}
            onKeyDown={(e) => onKeyDown(e, i)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-${active.id}`} tabIndex={0}>
        {active.panel}
      </div>
    </div>
  );
}
