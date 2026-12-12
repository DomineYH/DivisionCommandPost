import { ApiError, type CommandAck, type CommandId, type ControlRequest, type Side, type SideCommandSetup } from "@/api";

type Send = (req: ControlRequest) => Promise<CommandAck>;

// 지휘 방식 적용의 보낸 함(#26 outbox.ts와 같은 규칙): 응답(ack)을 받을 때까지 진영마다 명령 id를 갖는다.
// 같은 초안을 다시 적용하면 같은 id라 서버가 한 번만 반영하고, 다른 초안이면 새 id다. 전투 화면이 가지므로 창·탭이 닫혀도 남는다
export function createSetupBox(newId: () => CommandId) {
  const unacked = new Map<Side | "mine", { id: CommandId; setup: string }>();
  return {
    async apply(send: Send, setup: SideCommandSetup, as?: Side) {
      const slot = as ?? "mine", key = JSON.stringify(setup);
      const prev = unacked.get(slot);
      const id = prev?.setup === key ? prev.id : newId();
      unacked.set(slot, { id, setup: key });
      const settle = () => unacked.get(slot)?.id === id && unacked.delete(slot);
      try {
        const ack = await send({ id, kind: "setup", setup, ...(as && { as }) });
        settle();
        return ack;
      } catch (e) {
        // 서버가 이 초안을 받지 않는다고 답했다. 그 밖의 실패(요청 실패·응답 유실)는 남겨 같은 id로 다시 보낸다
        if (e instanceof ApiError && (e.code === "key_missing" || e.code === "external_ai_not_allowed")) settle();
        throw e;
      }
    },
  };
}

export type SetupBox = ReturnType<typeof createSetupBox>;
