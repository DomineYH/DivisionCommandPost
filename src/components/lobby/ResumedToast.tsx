"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Toast } from "@/components/ui/Toast";
import { ko } from "@/messages/ko";

// 새 1인 대전 대신 끝나지 않은 것을 열었다(soloPath의 resumed)
export function ResumedToast() {
  const resumed = useSearchParams().has("resumed");
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSeen(true), 5000);
    return () => clearTimeout(timer);
  }, []);
  return resumed && !seen && <Toast>{ko.lobby.resumed}</Toast>;
}
