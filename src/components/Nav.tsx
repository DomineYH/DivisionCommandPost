"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ko } from "@/messages/ko";
import { routes } from "@/routes";
import styles from "./Nav.module.css";

export function Nav() {
  const pathname = usePathname();
  return (
    <nav aria-label={ko.nav.label}>
      <ul className={styles.list}>
        {routes.filter((r) => !r.hidden).map((r) => (
          <li key={r.path}>
            <Link href={r.path} className={styles.link} aria-current={r.path === pathname ? "page" : undefined}>
              {ko[r.titleKey].title}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
