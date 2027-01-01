"use client";

import { useParams } from "next/navigation";
import type { RoomId } from "@/api";
import { features } from "@/components/features";
import { RoomsSoon } from "@/components/lobby/RoomsSoon";
import { WaitingRoom } from "@/components/lobby/WaitingRoom";

export default function RoomPage() {
  const { roomId } = useParams<{ roomId: string }>();
  return features.rooms ? <WaitingRoom roomId={decodeURIComponent(roomId) as RoomId} /> : <RoomsSoon />;
}
