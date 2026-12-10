import { Lobby } from "@/components/lobby/Lobby";
import { ko } from "@/messages/ko";

export default function LobbyPage() {
  return (
    <>
      <h1>{ko.lobby.title}</h1>
      <Lobby />
    </>
  );
}
