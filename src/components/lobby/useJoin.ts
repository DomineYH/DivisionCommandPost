"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { getGameApi } from "@/api";
import { lobbyError, thenIfStillHere } from "@/components/lobby/rules";

// 방 코드로 들어가 대기실로 옮긴다. 거부되면 이유 문구를 돌려준다
export function useJoin() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function join(code: string) {
    setBusy(true);
    setError(null);
    try {
      await thenIfStillHere(getGameApi().joinRoom({ code }), (room) => router.push(`/lobby/room/${room.id}`));
    } catch (e) {
      setError(lobbyError(e));
      setBusy(false);
    }
  }

  return { join, error, busy };
}
