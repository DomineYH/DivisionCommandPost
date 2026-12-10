"use client";

import { useParams } from "next/navigation";
import type { RoomId } from "@/api";
import { WaitingRoom } from "@/components/lobby/WaitingRoom";

export default function RoomPage() {
  const { roomId } = useParams<{ roomId: string }>();
  return <WaitingRoom roomId={decodeURIComponent(roomId) as RoomId} />;
}
