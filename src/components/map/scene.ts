import { Application, Container, Graphics, Text } from "pixi.js";
import type { BattleMap, BattleSync, ContactId, Hex, OwnUnit, UnitId, UnitType } from "@/api";
import { ko } from "@/messages/ko";
import { center, hexAt, mapSize, type Point } from "@/components/map/hex";
import { placeLabels, type Box, type Placement } from "@/components/map/labels";
import { animated, atRest, gameNow, trackPoint, unitPoint, updateSteps, updateTracks, type Step, type Track } from "@/components/map/motion";
import { drawOverlays, drawPending, pendingTarget, type OverlayCtx } from "@/components/map/overlays";
import { BASE, COLOR, drawMarker, markerColors, type Marker } from "@/components/map/symbols";
import { drawFog, drawNight, drawTerrain } from "@/components/map/terrain";

export type MapMode = "select" | "move" | "attack" | "fire" | "patrol";
export type LabelMode = "summary" | "detail" | "off";
export type SceneInput = {
  map: BattleMap;
  sync: BattleSync;
  unitTypes: UnitType[];
  selection: UnitId[];
  mode: MapMode;
  labels: LabelMode;
  ownAs?: "friend" | "foe"; // 기본 friend. foe면 myUnits를 적 색, contacts·ghosts를 아군 색으로 그린다(리플레이 상대 시야)
};
export type ContextTarget = { hex: Hex; unitId?: UnitId; contactId?: ContactId };
export type SceneHandlers = {
  hexClick(hex: Hex): void;
  unitClick(id: UnitId, shift: boolean): void;
  contactClick(id: ContactId): void;
  contextMenu(target: ContextTarget): void;
};

const MIN_ZOOM = 0.6;
const MAX_ZOOM = 5;
const DRAG_PX = 6;
const RELAYOUT_MS = 100; // 카메라나 표지가 움직일 때 라벨 자리를 다시 잡는 최소 간격
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const fmt = (n: number) => Math.round(n).toLocaleString("ko-KR");
const TEXT = { fontFamily: "sans-serif", fontSize: 11, fill: 0xeef2f5, lineHeight: 13 };

type View = {
  root: Container;
  sym: Graphics;
  label: Container;
  bg: Graphics;
  text: Text;
  sig: string;
  lines: string;
  ghost: boolean;
  side: number;
  where: () => Point; // 세계 좌표
  hit: { unitId?: UnitId; contactId?: ContactId } | null;
  screen: Point;
  place: Placement | null;
};

// 지울 때 Graphics의 그리기 자료(GraphicsContext)도 바로 푼다. 기본값은 Pixi GC가 나중에 거둔다.
const DROP = { children: true, context: true } as const;

export function dropView(v: Pick<View, "root" | "label">) {
  v.root.destroy(DROP);
  v.label.destroy(DROP);
}

export class MapScene {
  private input: SceneInput | null = null;
  private readonly world = new Container();
  private readonly terrain = new Graphics();
  private readonly fog = new Graphics();
  private readonly night = new Graphics();
  private readonly over = new Graphics();
  private readonly objLayer = new Container();
  private readonly markers = new Container();
  private readonly leaders = new Graphics();
  private readonly labelLayer = new Container();
  private readonly pendingLayer = new Container();
  private views = new Map<string, View>();
  private pendingTexts = new Map<string, Text>();
  private objectives: { hex: Hex; root: Container }[] = [];
  private tracks = new Map<ContactId, Track>();
  private steps = new Map<UnitId, Step>();
  private receivedAt = 0;
  private fogKey = "";
  private cam = { s: 1, ox: 0, oy: 0 };
  private layout = { dirty: true, cam: this.cam, at: 0 };
  private drawn = { dirty: true, cam: this.cam, size: "" }; // 마지막으로 그린 상태. 바뀐 것이 없으면 그리지 않는다
  private wasLive = false;
  private drag: { x: number; y: number; ox: number; oy: number; moved: boolean } | null = null;
  private hover: Hex | null = null;
  private readonly off: (() => void)[] = [];

  private constructor(private readonly app: Application, private readonly on: SceneHandlers) {}

  static async create(host: HTMLElement, on: SceneHandlers) {
    const app = new Application();
    await app.init({ resizeTo: host, antialias: true, background: 0x14170f /* --color-map-bg */, resolution: devicePixelRatio, autoDensity: true });
    const scene = new MapScene(app, on);
    try {
      host.appendChild(app.canvas);
      app.stage.eventMode = "none"; // 입력은 listen()이 직접 판정한다
      scene.world.addChild(scene.terrain, scene.fog, scene.night);
      app.stage.addChild(scene.world, scene.over, scene.objLayer, scene.markers, scene.leaders, scene.labelLayer, scene.pendingLayer);
      scene.listen(app.canvas);
      app.ticker.remove(app.render, app);
      app.ticker.add(() => scene.frame() && app.render());
    } catch (e) {
      scene.destroy();
      throw e;
    }
    return scene;
  }

  destroy() {
    for (const f of this.off) f();
    this.app.destroy(true, DROP);
  }

  update(next: SceneInput) {
    const prev = this.input;
    this.input = next;
    if (prev?.map !== next.map) {
      this.terrain.clear();
      drawTerrain(this.terrain, next.map);
      this.buildObjectives(next);
      this.fit();
    }
    if (prev?.sync !== next.sync || prev?.ownAs !== next.ownAs) {
      const now = performance.now();
      this.receivedAt = now;
      this.tracks = updateTracks(this.tracks, next.sync.contacts, now);
      this.steps = updateSteps(this.steps, next.sync.myUnits, next.sync.gameTime);
      const key = next.sync.visibleHexes.join(",");
      if (key !== this.fogKey || prev?.map !== next.map) drawFog(this.fog, next.map, new Set(next.sync.visibleHexes));
      this.fogKey = key;
      drawNight(this.night, next.map, next.sync.night);
      this.colorObjectives(next);
    }
    this.syncViews(next);
    this.layout.dirty = true;
    this.drawn.dirty = true;
    delete this.app.canvas.dataset.contacts; // 새 입력은 아직 그리지 않았다
  }

  zoomBy(f: number, at?: Point) {
    const p = at ?? { x: this.app.screen.width / 2, y: this.app.screen.height / 2 };
    const s = clamp(this.cam.s * f, MIN_ZOOM, MAX_ZOOM);
    this.cam = { s, ox: p.x - ((p.x - this.cam.ox) * s) / this.cam.s, oy: p.y - ((p.y - this.cam.oy) * s) / this.cam.s };
  }

  centerOn(h: Hex) {
    const p = center(h), V = this.app.screen;
    this.cam = { ...this.cam, ox: V.width / 2 - p.x * this.cam.s, oy: V.height / 2 - p.y * this.cam.s };
  }

  fit() {
    if (!this.input) return;
    const { w, h } = mapSize(this.input.map.width, this.input.map.height), V = this.app.screen;
    const s = clamp(Math.min(V.width / w, V.height / h), MIN_ZOOM, MAX_ZOOM);
    this.cam = { s, ox: (V.width - w * s) / 2, oy: (V.height - h * s) / 2 };
  }

  private toScreen = (p: Point): Point => ({ x: p.x * this.cam.s + this.cam.ox, y: p.y * this.cam.s + this.cam.oy });
  private toWorld = (x: number, y: number): Point => ({ x: (x - this.cam.ox) / this.cam.s, y: (y - this.cam.oy) / this.cam.s });

  // ── 표지: id별로 재사용하고 모양이 바뀔 때만 다시 그린다 ──
  private syncViews(inp: SceneInput) {
    const { sync, labels } = inp, sel = new Set<string>(inp.selection), types = new Map(inp.unitTypes.map((t) => [t.id as string, t]));
    const keep = new Set<string>();
    const L = ko.map, foe = inp.ownAs === "foe";
    const put = (key: string, marker: Marker, lines: string[], where: () => Point, hit: View["hit"]) => {
      const m: Marker = foe ? { ...marker, foe } : marker;
      keep.add(key);
      const v = this.views.get(key) ?? this.addView(key);
      const sig = JSON.stringify(m);
      if (sig !== v.sig) drawMarker(v.sym, m);
      v.sig = sig;
      v.where = where;
      v.hit = hit;
      v.ghost = m.kind === "ghost";
      const side = markerColors(m).side;
      const text = labels === "off" ? "" : lines.join("\n");
      if (text !== v.lines || side !== v.side) {
        v.side = side;
        v.text.text = text;
        v.text.style.fill = v.ghost ? 0xb9a9a6 : 0xeef2f5;
        v.bg.clear().rect(0, 0, v.text.width + 8, v.text.height + 3).fill({ color: v.ghost ? 0x141414 : 0x0e1116, alpha: v.ghost ? 0.55 : 0.8 })
          .rect(0, 0, 2, v.text.height + 3).fill(v.side);
      }
      v.lines = text;
      v.label.visible = text !== "";
    };
    for (const u of sync.myUnits) {
      if (u.status === "destroyed") continue;
      const b = L.branch[u.branch], type = types.get(u.typeId);
      const step = () => this.steps.get(u.id)!;
      put(`u:${u.id}`, {
        kind: "own", branch: u.branch, size: type?.size ?? "", selected: sel.has(u.id),
        strength: Math.round((u.strength / u.strengthMax) * 20) / 20, morale: Math.round(u.morale),
      }, labels === "detail"
        ? [u.name, L.ownDetail(b, fmt(u.strength), fmt(u.strengthMax), Math.round(u.morale), u.entrench)]
        : [L.ownSummary(b, fmt(u.strength), Math.round(u.morale))],
      () => unitPoint(u, step(), this.gameMinute()), { unitId: u.id });
    }
    for (const c of sync.contacts) {
      const track = () => this.tracks.get(c.contactId)!;
      if (c.level === "identified") {
        const head = L.enemyStrength(L.branch[c.branch], fmt(c.strengthApprox));
        put(`c:${c.contactId}`, { kind: "identified", branch: c.branch },
          labels === "detail" ? [head, `${c.entrenched ? `${L.entrenched} · ` : ""}${c.moving ? L.moving : L.halted}`] : [head],
          () => trackPoint(track(), performance.now()), { contactId: c.contactId });
      } else {
        put(`c:${c.contactId}`, { kind: "unidentified" }, [L.unidentified], () => trackPoint(track(), performance.now()), { contactId: c.contactId });
      }
    }
    for (const g of sync.ghosts) {
      const p = center(g.hex);
      put(`g:${g.hex.q},${g.hex.r},${g.lastSeenAt}`, { kind: "ghost" }, [L.ghost(Math.round(sync.gameTime - g.lastSeenAt))], () => p, null);
    }
    for (const [key, v] of this.views) {
      if (keep.has(key)) continue;
      dropView(v);
      this.views.delete(key);
    }
  }

  private addView(key: string): View {
    const root = new Container(), sym = new Graphics(), label = new Container(), bg = new Graphics(), text = new Text({ text: "", style: TEXT });
    text.position.set(5, 1);
    root.addChild(sym);
    label.addChild(bg, text);
    this.markers.addChild(root);
    this.labelLayer.addChild(label);
    const v: View = { root, sym, label, bg, text, sig: "", lines: "", ghost: false, side: 0, where: () => ({ x: 0, y: 0 }), hit: null, screen: { x: 0, y: 0 }, place: null };
    this.views.set(key, v);
    return v;
  }

  // 목표 지점: 확대와 무관하게 같은 화면 크기.
  private buildObjectives({ map }: SceneInput) {
    this.objLayer.removeChildren().forEach((c) => c.destroy(DROP));
    this.objectives = map.objectives.map((o) => {
      const root = new Container(), ring = new Graphics(), text = new Text({ text: `★${o.points} ${o.name}`, style: { ...TEXT, fontWeight: "bold", fill: 0xffe08a } });
      const bg = new Graphics().rect(-text.width / 2 - 4, 17, text.width + 8, 15).fill({ color: 0x141414, alpha: 0.75 });
      text.anchor.set(0.5, 0);
      text.position.set(0, 18);
      root.addChild(ring, bg, text);
      root.label = o.id;
      this.objLayer.addChild(root);
      return { hex: o.hex, root };
    });
  }

  private colorObjectives({ map, sync, ownAs }: SceneInput) {
    map.objectives.forEach((o, k) => {
      const owner = sync.objectives.find((x) => x.id === o.id)?.owner;
      const ring = this.objectives[k].root.children[0] as Graphics;
      const mine = (owner === sync.mySide) !== (ownAs === "foe");
      ring.clear().circle(0, 0, 15).stroke({ width: 2.5, color: mine ? COLOR.mine : COLOR.enemy });
    });
  }

  private gameMinute() {
    return this.input ? gameNow(this.input.sync, performance.now() - this.receivedAt) : 0;
  }

  // ── 매 프레임 ──
  // 시간에 따라 바뀌는 것이 있으면 매 프레임, 아니면 바뀐 때만 그린다.
  // 움직임이 끝난 첫 프레임은 최종 모습과 라벨 자리를 한 번 더 그린다.
  private frame() {
    const inp = this.input;
    if (!inp) return false;
    const now = performance.now(), size = `${this.app.screen.width}x${this.app.screen.height}`;
    const live = animated(inp.sync, this.tracks, this.receivedAt, now);
    if (this.wasLive && !live) this.drawn.dirty = this.layout.dirty = true;
    this.wasLive = live;
    if (!live && !this.drawn.dirty && this.drawn.cam === this.cam && this.layout.cam === this.cam && this.drawn.size === size) return false;
    this.drawn = { dirty: false, cam: this.cam, size };
    const { s, ox, oy } = this.cam, gm = this.gameMinute();
    this.world.position.set(ox, oy);
    this.world.scale.set(s);
    const h = clamp(11 * s, 9, 22);
    for (const v of this.views.values()) {
      v.screen = this.toScreen(v.where());
      v.root.position.set(v.screen.x, v.screen.y);
      v.root.scale.set(h / BASE);
    }
    // 시험이 읽는다: 그려서 클릭 판정(v.screen)이 맞는 적 표지 자리. 미끄러지는 표지가 있으면 달지 않는다
    if ([...this.tracks.values()].every((t) => atRest(t, now)))
      this.app.canvas.dataset.contacts = JSON.stringify(inp.sync.contacts.map((c) => ({ id: c.contactId, q: c.hex.q, r: c.hex.r, level: c.level })));
    else delete this.app.canvas.dataset.contacts;
    for (const o of this.objectives) {
      const p = this.toScreen(center(o.hex));
      o.root.position.set(p.x, p.y);
    }
    const ctx: OverlayCtx = {
      sync: inp.sync, mode: inp.mode, selected: new Set(inp.selection), types: new Map(inp.unitTypes.map((t) => [t.id as string, t])),
      now: gm, hover: this.hover, toScreen: this.toScreen, scale: s,
      unitAt: (u: OwnUnit) => this.views.get(`u:${u.id}`)?.screen ?? this.toScreen(center(u.hex)),
      targetOf: (u: OwnUnit) => (u.order.type === "attack" ? this.contactAt(u.order.target) : null),
    };
    drawOverlays(this.over, ctx);
    this.drawPendings(ctx, now);
    if (this.layout.dirty || ((live || this.layout.cam !== this.cam) && now - this.layout.at > RELAYOUT_MS)) this.placeAll(h, now);
    this.leaders.clear();
    for (const v of this.views.values()) {
      if (!v.place || !v.label.visible) continue;
      const x = v.screen.x + v.place.dx, y = v.screen.y + v.place.dy;
      v.label.position.set(x, y);
      if (v.place.leader) this.leaders.moveTo(v.screen.x, v.screen.y).lineTo(x > v.screen.x ? x : x + v.bg.width, y + v.bg.height / 2);
    }
    this.leaders.stroke({ width: 1, color: 0xffffff, alpha: 0.5 });
    return true;
  }

  private contactAt(id: string) {
    return this.views.get(`c:${id}`)?.screen ?? null;
  }

  private drawPendings(ctx: OverlayCtx, now: number) {
    const live = new Set<string>();
    for (const p of this.input!.sync.pending) {
      const id = p.command.id;
      live.add(id);
      const u = this.input!.sync.myUnits.find((x) => x.id === p.command.unitId);
      if (!u) continue;
      const from = ctx.unitAt(u), to = pendingTarget(p.command, from, ctx, (c) => this.contactAt(c));
      drawPending(this.over, from, to);
      let t = this.pendingTexts.get(id);
      if (!t) {
        t = new Text({ text: "", style: { ...TEXT, fill: 0xffffff } });
        this.pendingLayer.addChild(t);
        this.pendingTexts.set(id, t);
      }
      const left = Math.max(0, p.appliesInMs - (now - this.receivedAt)) / 1000;
      t.text = ko.map.pending(ko.map.command[p.command.type], left.toFixed(1));
      t.position.set(to.x + 10, to.y - 22);
    }
    for (const [id, t] of this.pendingTexts)
      if (!live.has(id)) {
        t.destroy();
        this.pendingTexts.delete(id);
      }
  }

  // 화면 안 라벨만 자리를 잡는다. 선택 부대 → 아군 → 적 → 잔상 순서.
  private placeAll(h: number, now: number) {
    const V = this.app.screen, sel = new Set<string>(this.input!.selection), r = h * 0.9;
    const all = [...this.views.entries()];
    const markers: Box[] = all.map(([, v]) => ({ x: v.screen.x - r, y: v.screen.y - r, w: 2 * r, h: 2 * r }));
    for (const { root } of this.objectives) {
      const half = Math.max(16, root.width / 2);
      markers.push({ x: root.x - half, y: root.y - 16, w: 2 * half, h: 48 });
    }
    const rank = ([k, v]: [string, View]) => (sel.has(k.slice(2)) && k.startsWith("u:") ? 0 : k.startsWith("u:") ? 1 : v.ghost ? 3 : 2);
    const shown = all
      .filter(([, v]) => {
        const on = v.label.visible && v.screen.x > -100 && v.screen.x < V.width + 100 && v.screen.y > -50 && v.screen.y < V.height + 50;
        if (!on) v.place = null;
        v.label.renderable = on;
        return on;
      })
      .sort((a, b) => rank(a) - rank(b));
    const placed = placeLabels(shown.map(([, v]) => ({ x: v.screen.x, y: v.screen.y, w: v.bg.width, h: v.bg.height, r })), markers);
    shown.forEach(([, v], i) => (v.place = placed[i]));
    this.layout = { dirty: false, cam: this.cam, at: now };
  }

  // ── 입력: 드래그 이동, 커서 기준 휠 확대, 클릭·우클릭 ──
  private listen(el: HTMLCanvasElement) {
    const at = (e: MouseEvent) => {
      const b = el.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };
    const hexOf = (p: Point) => (this.input ? hexAt(this.toWorld(p.x, p.y), this.input.map.width, this.input.map.height) : null);
    const hitAt = (p: Point) => {
      const h = clamp(11 * this.cam.s, 9, 22);
      let found: View | null = null;
      for (const v of this.views.values()) if (v.hit && Math.abs(p.x - v.screen.x) < h * 0.9 && Math.abs(p.y - v.screen.y) < h * 0.75) found = v;
      return found?.hit ?? null;
    };
    const add = <K extends keyof HTMLElementEventMap>(type: K, f: (e: HTMLElementEventMap[K]) => void, opt?: AddEventListenerOptions) => {
      el.addEventListener(type, f, opt);
      this.off.push(() => el.removeEventListener(type, f));
    };
    add("pointerdown", (e) => {
      if (e.button !== 0) return;
      const p = at(e);
      this.drag = { x: p.x, y: p.y, ox: this.cam.ox, oy: this.cam.oy, moved: false };
      el.setPointerCapture(e.pointerId);
    });
    add("pointermove", (e) => {
      const p = at(e);
      const hover = hexOf(p);
      if (this.input?.mode !== "select" && (hover?.q !== this.hover?.q || hover?.r !== this.hover?.r)) this.drawn.dirty = true;
      this.hover = hover;
      const d = this.drag;
      if (!d) return;
      if (Math.hypot(p.x - d.x, p.y - d.y) > DRAG_PX) d.moved = true;
      if (d.moved) this.cam = { ...this.cam, ox: d.ox + p.x - d.x, oy: d.oy + p.y - d.y };
    });
    add("pointerup", (e) => {
      const d = this.drag;
      this.drag = null;
      if (e.button !== 0 || !d || d.moved) return;
      const p = at(e), hit = hitAt(p), hex = hexOf(p);
      if (hit?.unitId) this.on.unitClick(hit.unitId, e.shiftKey);
      else if (hit?.contactId) this.on.contactClick(hit.contactId);
      else if (hex) this.on.hexClick(hex);
    });
    const endDrag = () => (this.drag = null);
    add("pointercancel", endDrag);
    add("lostpointercapture", endDrag);
    add("contextmenu", (e) => {
      e.preventDefault();
      const p = at(e), hex = hexOf(p);
      if (hex) this.on.contextMenu({ hex, ...hitAt(p) });
    });
    add("wheel", (e) => {
      e.preventDefault();
      this.zoomBy(Math.exp(-e.deltaY * 0.0015), at(e));
    }, { passive: false });
  }
}
