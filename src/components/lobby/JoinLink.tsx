"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { getGameApi } from "@/api";
import { lobbyError } from "@/components/lobby/rules";
import { ko } from "@/messages/ko";
import styles from "./lobby.module.css";

const t = ko.lobby;

// 초대 링크로 열면 바로 들어가고 대기실로 바꿔 놓는다(뒤로 가기로 다시 들어가지 않게)
export function JoinLink({ code }: { code: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    getGameApi()
      .joinRoom({ code })
      .then((room) => live && router.replace(`/lobby/room/${room.id}`), (e) => live && setError(lobbyError(e)));
    return () => {
      live = false;
    };
  }, [code, router]);

  return (
    <>
      <h1>{t.room.title}</h1>
      {error ? (
        <>
          <p role="alert" className={styles.error}>
            {error}
          </p>
          <Link href="/lobby">{t.room.toLobby}</Link>
        </>
      ) : (
        <p>{t.room.joining}</p>
      )}
    </>
  );
}
