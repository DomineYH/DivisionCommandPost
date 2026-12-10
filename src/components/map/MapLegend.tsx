import type { ReactNode } from "react";
import { ko } from "@/messages/ko";
import { COLOR as C } from "@/components/map/symbols";

// 지도 표지와 같은 색·모양(symbols.ts)을 SVG로 옮긴 범례.
const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;
const diamond = "17,3 31,12 17,21 3,12";

const ITEMS: [ReactNode, string][] = [
  [
    <g key="own" stroke={hex(C.ownLine)} strokeWidth="1.4">
      <rect x="6" y="5" width="22" height="14" fill={hex(C.ownFill)} />
      <path d="M6 5 L28 19 M6 19 L28 5" />
    </g>,
    ko.map.legend.own,
  ],
  [
    <g key="id" stroke={hex(C.enemyLine)} strokeWidth="1.4">
      <polygon points={diamond} fill={hex(C.idFill)} />
      <path d="M11 9 L23 15 M11 15 L23 9" />
    </g>,
    ko.map.legend.identified,
  ],
  [
    <g key="un">
      <polygon points={diamond} fill={hex(C.unFill)} stroke={hex(C.enemyLine)} strokeWidth="1.4" />
      <text x="17" y="16" textAnchor="middle" fontSize="11" fontWeight="bold" fill={hex(C.enemyLine)}>{ko.map.unknown}</text>
    </g>,
    ko.map.legend.unidentified,
  ],
  [<polygon key="gh" points={diamond} fill="none" stroke={hex(C.ghostLine)} strokeWidth="1.4" strokeDasharray="3 2" />, ko.map.legend.ghost],
  [<rect key="fog" x="2" y="4" width="30" height="16" fill="rgba(8,11,18,.6)" stroke="#444" />, ko.map.legend.fog],
  [<rect key="night" x="2" y="4" width="30" height="16" fill="rgba(15,25,70,.6)" stroke="#444" />, ko.map.legend.night],
];

export function MapLegend() {
  return (
    <section aria-label={ko.map.legend.title}>
      <h2>{ko.map.legend.title}</h2>
      <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gridTemplateColumns: "auto 1fr", gap: "4px 8px", alignItems: "center" }}>
        {ITEMS.map(([icon, text]) => (
          <li key={text} style={{ display: "contents" }}>
            <svg width="34" height="24" aria-hidden="true">{icon}</svg>
            <span>{text}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
