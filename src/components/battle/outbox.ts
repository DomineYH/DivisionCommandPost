import type { Command, CommandRejectReason, PendingCommand, SyncRequest, SyncResponse } from "@/api";

export type Rejection = { command: Command; reason: CommandRejectReason };

// 보낸 함: 응답(acks)을 받을 때까지 매 sync에 같은 id로 다시 싣는다. 서버는 같은 id를 한 번만 반영한다.
// 겹친 sync(알림·폴링)의 응답이 같은 ack를 다시 가져와도 아직 함에 있던 명령만 정리하고 알린다.
export function createOutbox() {
  let sent: Command[] = [];
  return {
    get commands() {
      return sent;
    },
    add(cmds: Command[]) {
      sent = [...sent, ...cmds];
    },
    // send가 실패하면(요청 실패·응답 유실) 함은 그대로이고 예외가 그대로 나간다
    async sync(send: (req?: SyncRequest) => Promise<SyncResponse>) {
      const response = await send(sent.length ? { commands: sent } : undefined);
      const acks = new Map(response.acks.map((a) => [a.id, a]));
      const rejected: Rejection[] = [];
      for (const c of sent) {
        const a = acks.get(c.id);
        if (a && !a.accepted) rejected.push({ command: c, reason: a.reason });
      }
      sent = sent.filter((c) => !acks.has(c.id));
      return { response, rejected };
    },
  };
}

// 대기 목록: 서버가 이미 대기열에 둔 명령(pending)은 보낸 함에서 빼고 센다
export function queueOf(outbox: Command[], pending: PendingCommand[]) {
  const queued = new Set(pending.map((p) => p.command.id));
  const sending = outbox.filter((c) => !queued.has(c.id));
  return { sending, pending, count: sending.length + pending.length };
}

export type Queue = ReturnType<typeof queueOf>;
