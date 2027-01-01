"use client";

import { useParams } from "next/navigation";
import { features } from "@/components/features";
import { JoinLink } from "@/components/lobby/JoinLink";
import { RoomsSoon } from "@/components/lobby/RoomsSoon";

// 초대 링크. 로그인은 관문이 같은 주소에서 받는다
export default function JoinPage() {
  const { code } = useParams<{ code: string }>();
  return features.rooms ? <JoinLink code={decodeURIComponent(code)} /> : <RoomsSoon />;
}
