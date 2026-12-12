import type { ContactId, Replay, ReplayFrame, ReplayPlayer, ReplayView, Side, UnitId } from "@/api/types";
import { ApiError } from "@/api/errors";
import { mapOf } from "@/api/fake/data";
import { DATA_VERSION, EngineSim, RULE_VERSION, setupOf } from "@/api/fake/engineSim";
import { battleView, createFog, ownUnit, recordLosses, refresh, score, type FogState } from "@/api/fake/fog";

// 리플레이 재생기(계획 5장): 기록의 편성·배치·시드로 엔진을 다시 만들고 inputs를 같은 순서로 먹인다. 내장 AI는 재생 때 다시 돈다.
// 게임 분 k의 상태 = k분까지 걸은 뒤, 진영 시야를 지연 0 규칙으로 갱신하고, at = k인 입력을 order 순으로 넣은 상태.
// 진영 시야(접촉 번호·잔상·본 손실)는 재생기 안에서만 뜻이 있다. 실제 전투의 번호와 점수 갱신 시점은 지연에 따라 달랐다.
// M1에서는 TS 엔진, M2에서는 WASM 코어가 이 자리를 맡는다.
const SIDES: readonly Side[] = ["attacker", "defender"];
const SAVE_EVERY = 60; // 저장점 간격(게임 분). 뒤로 가면 가까운 저장점에서 다시 돈다

type Point = { state: ReturnType<EngineSim["save"]>; fogs: Record<Side, FogState>; cursor: number };

export function replayPlayer(r: Replay): ReplayPlayer {
  // 판(ruleVersion·dataVersion)이 다르면 같은 입력으로 같은 전투가 나오지 않는다. M1 각본 기록(fake-script-1)도 여기서 막힌다(C7)
  if (r.ruleVersion !== RULE_VERSION || r.dataVersion !== DATA_VERSION) throw new ApiError("unavailable", "version");
  const map = mapOf(r.mapId);
  if (!map) throw new ApiError("unavailable", "map");
  const points = Object.fromEntries(map.objectives.map((o) => [o.id, o.points]));
  const sim = new EngineSim(setupOf(r));
  const inputs = [...r.inputs].sort((a, b) => a.at - b.at || a.order - b.order);
  let fogs: Record<Side, FogState> = { attacker: createFog(), defender: createFog() };
  let cursor = 0;
  const saved = new Map<number, Point>();

  const arrive = () => {
    for (const side of SIDES) refresh(fogs[side], sim.truth(), side, 0);
    while (cursor < inputs.length && inputs[cursor].at === sim.time) sim.feed(inputs[cursor++]);
    if (sim.time % SAVE_EVERY === 0 && !saved.has(sim.time)) saved.set(sim.time, { state: sim.save(), fogs: structuredClone(fogs), cursor });
  };
  const seek = (at: number) => {
    at = Math.max(0, Math.min(r.duration, Math.floor(at)));
    if (at < sim.time) {
      const k = Math.max(...[...saved.keys()].filter((x) => x <= at));
      const p = saved.get(k)!;
      sim.restore(p.state);
      fogs = structuredClone(p.fogs);
      cursor = p.cursor;
    }
    while (sim.time < at) {
      const before = sim.truth();
      sim.step();
      for (const side of SIDES) recordLosses(fogs[side], before, sim.truth(), side);
      arrive();
    }
  };
  arrive();

  // 공격 명령의 대상은 그 진영 장부의 접촉 번호로 보인다(전투 화면과 같은 모양)
  const contactsOf = (side: Side) => {
    const out = new Map<UnitId, ContactId>();
    for (const u of sim.truth().units)
      if (u.side === side && u.order.type === "attack") {
        const c = fogs[side].ledger.get(u.order.target);
        if (c) out.set(u.id, c.contactId);
      }
    return out;
  };

  return {
    duration: r.duration,
    frame(at: number, view: ReplayView): ReplayFrame {
      seek(at);
      const t = sim.truth();
      const base = {
        at: t.time,
        ended: t.time >= r.duration ? r.end.reason : null,
        weather: t.env.weather,
        night: t.env.night,
        objectives: t.objectives,
      };
      if (view === "all") {
        const own = { attacker: contactsOf("attacker"), defender: contactsOf("defender") };
        const real = { attacker: score(t, "attacker", points), defender: score(t, "defender", points) };
        return structuredClone({ ...base, score: real, view, units: t.units.map((u) => ({ ...ownUnit(u, own[u.side].get(u.id)), side: u.side })) });
      }
      const v = battleView(fogs[view], t, view, { now: 0, delaySec: 0, points, attackContacts: contactsOf(view) });
      const seen = view === "attacker" ? { attacker: v.score.mine, defender: v.score.enemy } : { attacker: v.score.enemy, defender: v.score.mine };
      return structuredClone({
        ...base,
        score: seen,
        view,
        units: v.myUnits.map((u) => ({ ...u, side: view })),
        visibleHexes: v.visibleHexes,
        contacts: v.contacts,
        ghosts: v.ghosts,
      });
    },
    hash() {
      seek(r.duration);
      return sim.hash();
    },
  };
}
