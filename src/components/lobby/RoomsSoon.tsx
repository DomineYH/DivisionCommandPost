import Link from "next/link";
import { ko } from "@/messages/ko";

// 방이 아직 없는 빌드에서 초대 링크나 대기실 주소를 열었다
export function RoomsSoon() {
  return (
    <>
      <h1>{ko.lobby.room.title}</h1>
      <p>{ko.ui.soon}</p>
      <Link href="/lobby">{ko.lobby.room.toLobby}</Link>
    </>
  );
}
