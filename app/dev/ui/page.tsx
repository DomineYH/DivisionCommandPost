import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Panel } from "@/components/ui/Panel";
import { Select } from "@/components/ui/Select";
import { Table } from "@/components/ui/Table";
import { Tabs } from "@/components/ui/Tabs";
import { TextInput } from "@/components/ui/TextInput";
import { ko } from "@/messages/ko";
import { contrastRatio } from "@/styles/contrast";
import { colors, forbiddenPairs } from "@/styles/tokens";
import { Overlays } from "./Overlays";
import styles from "./page.module.css";

// DEV_UI는 빌드 때가 아니라 요청 때 읽는다: 한 빌드 산출물을 어느 환경에서 띄우든 같은 판단
export const dynamic = "force-dynamic";

const t = ko.devUi;
const kebab = (name: string) => name.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`);
const textSizes = ["xs", "sm", "md", "lg", "xl", "2xl", "3xl"];
const spaces = [1, 2, 3, 4, 5, 6, 7];
const statusTone = { 확인됨: "success", 추정: "warning", "출처 미확인": "danger" } as const;

export default function DevUiPage() {
  if (process.env.NODE_ENV === "production" && process.env.DEV_UI !== "1") notFound();
  return (
    <div className={styles.page}>
      <h1>{t.title}</h1>

      <Panel title={t.colors}>
        <div className={styles.swatches}>
          {Object.entries(colors).map(([name, hex]) => (
            <div key={name} className={styles.swatch}>
              <span className={styles.chip} style={{ background: `var(--color-${kebab(name)})` }} />
              <span>
                {name}
                <br />
                <span className={styles.hex}>{hex}</span>
              </span>
            </div>
          ))}
        </div>
        <h3 className={styles.subhead}>{t.forbidden}</h3>
        <ul className={styles.forbidden}>
          {forbiddenPairs.map(({ fg, bg }) => (
            <li
              key={`${fg}-${bg}`}
              style={{ color: `var(--color-${kebab(fg)})`, background: `var(--color-${kebab(bg)})` }}
            >
              {fg} / {bg} · {contrastRatio(colors[fg], colors[bg]).toFixed(2)}:1
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title={t.typeScale}>
        {textSizes.map((s) => (
          <div key={s} style={{ fontSize: `var(--text-${s})` }}>
            --text-{s} · {t.typeSample}
          </div>
        ))}
      </Panel>

      <Panel title={t.spacing}>
        {spaces.map((s) => (
          <div key={s} className={styles.swatch}>
            <span className={styles.hex}>--space-{s}</span>
            <span className={styles.space} style={{ width: `var(--space-${s})` }} />
          </div>
        ))}
      </Panel>

      <Panel title={t.buttons}>
        <div className={styles.row}>
          <Button variant="primary">{t.primary}</Button>
          <Button>{t.secondary}</Button>
          <Button variant="danger">{t.danger}</Button>
          <Button disabled>{t.disabled}</Button>
        </div>
      </Panel>

      <Panel title={t.fields}>
        <div className={styles.row}>
          <TextInput label={t.roomCode} placeholder="7KQ2" />
          <Select label={t.side}>
            {t.sides.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </Select>
        </div>
      </Panel>

      <Panel title={t.tabs}>
        <Tabs
          label={t.tabsLabel}
          items={t.tabItems.map((i) => ({ id: i.id, label: i.label, panel: <p>{i.text}</p> }))}
        />
      </Panel>

      <Panel title={t.table}>
        <Table>
          <thead>
            <tr>
              {t.columns.map((c) => (
                <th key={c}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {t.rows.map((r) => (
              <tr key={r.unit}>
                <td>{r.unit}</td>
                <td>{r.type}</td>
                <td>{r.men}</td>
                <td>
                  <Badge tone={`grade${r.grade}`}>{r.grade}</Badge>
                </td>
                <td>
                  <Badge tone={statusTone[r.status]}>{r.status}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </Panel>

      <Panel title={t.panel}>
        <p>{t.panelText}</p>
      </Panel>

      <Panel title={t.overlays}>
        <div className={styles.row}>
          <Overlays />
        </div>
      </Panel>
    </div>
  );
}
