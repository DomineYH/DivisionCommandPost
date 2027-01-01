// 실제 서버의 전투. 서버는 새 사건과 기록만 주고 화면은 전체를 기대하므로 전투마다 모아 둔다 (ADR 0002 결정 1.4, 4.3)
import { ApiError } from "@/api/errors";
import type { AiLog, BattleEvent, CommandAck, ControlRequest, GameApi, MatchId, SyncResponse } from "@/api/types";

type Call = <T>(method: string, path: string, body?: unknown) => Promise<T>;
type Kept = { events: BattleEvent[]; cursor: number; ai: AiLog["entries"] };

const MAX_COMMANDS = 200; // 한 sync에 싣는 명령(결정 9). 나머지는 보낸 함에 남아 다음 sync에 간다
const TRIES = 5; // control 하나를 보내는 횟수. 끝없이 다시 보내면 뒤의 것이 가지 못한다
const AGAIN_MS = 1000;
const at = (id: MatchId, rest: string) => `/matches/${encodeURIComponent(id)}/${rest}`;

export function serverMatch(call: Call): Pick<GameApi, "createSolo" | "submitLoadout" | "submitDeploy" | "sync" | "control" | "resign" | "aiLog" | "replay"> {
  // ponytail: 열쇠가 전투뿐이다. 한 전투에 내 진영이 둘이거나(연습전, M5) 한 브라우저에서 두 사람이 차례로 볼 수 있게 되면(M4) 진영과 사용자를 더한다
  const matches = new Map<MatchId, Kept>();
  const lines = new Map<MatchId, Promise<unknown>>();

  function kept(id: MatchId): Kept {
    const k = matches.get(id) ?? { events: [], cursor: 0, ai: [] };
    matches.set(id, k);
    return k;
  }

  // 답을 잃으면 같은 ID로 다시 보낸다. 서버는 처음의 결정을 답한다
  async function answered(id: MatchId, req: ControlRequest): Promise<CommandAck> {
    for (let n = 1; ; n++) {
      try {
        return await call<CommandAck>("POST", at(id, "control"), req);
      } catch (e) {
        if (n === TRIES || !(e instanceof ApiError && (e.code === "unavailable" || e.code === "rate_limited"))) throw e;
        await new Promise((ok) => setTimeout(ok, AGAIN_MS));
      }
    }
  }

  return {
    createSolo: (req) => call("POST", "/matches", req),
    submitLoadout: (id, req) => call("POST", at(id, "loadout"), req),
    submitDeploy: (id, req) => call("POST", at(id, "deploy"), req),
    resign: (id, req) => call("POST", at(id, "resign"), req ?? {}),
    replay: (id) => call("GET", at(id, "replay")),

    async sync(id, req) {
      const k = kept(id);
      const commands = req?.commands?.slice(0, MAX_COMMANDS);
      const s = await call<SyncResponse>("POST", at(id, "sync"), { ...req, ...(commands && { commands }), since: String(k.cursor) });
      if (s.phase !== "battle") {
        matches.delete(id);
        lines.delete(id);
        return s;
      }
      // 겹친 요청의 답은 순서가 바뀌어 올 수 있다
      const fresh = s.events.filter((e) => e.seq > k.cursor);
      if (fresh.length) k.events = [...k.events, ...fresh];
      k.cursor = Math.max(k.cursor, Number(s.cursor));
      return { ...s, events: k.events };
    },

    // 한 전투의 control은 부른 순서대로 하나씩 간다: 멈춤과 재개가 엇갈려 닿지 않게
    control(id, req) {
      const turn = (lines.get(id) ?? Promise.resolve()).then(() => answered(id, req));
      lines.set(id, turn.catch(() => {}));
      return turn;
    },

    async aiLog(id) {
      const k = kept(id), after = k.ai.length;
      const log = await call<AiLog>("GET", at(id, `ai-log?after=${after}`));
      k.ai = [...k.ai, ...log.entries.slice(k.ai.length - after)];
      return { ...log, entries: k.ai };
    },
  };
}
