import Link from "next/link";
import { ko } from "@/messages/ko";
import { routes } from "@/routes";

export function Nav() {
  return (
    <nav aria-label={ko.nav.label}>
      <ul>
        {routes.map((r) => (
          <li key={r.path}>
            <Link href={r.path}>{ko[r.titleKey].title}</Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
