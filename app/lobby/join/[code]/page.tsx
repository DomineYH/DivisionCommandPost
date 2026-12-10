"use client";

import { useParams } from "next/navigation";
import { JoinLink } from "@/components/lobby/JoinLink";

// 초대 링크. 로그인은 관문이 같은 주소에서 받는다
export default function JoinPage() {
  const { code } = useParams<{ code: string }>();
  return <JoinLink code={decodeURIComponent(code)} />;
}
