import { Leaderboards } from "@/components/leaderboard/Leaderboards";
import { MyRecord } from "@/components/leaderboard/MyRecord";
import { ko } from "@/messages/ko";

export default function LeaderboardPage() {
  return (
    <>
      <h1>{ko.leaderboard.title}</h1>
      <Leaderboards />
      <MyRecord />
    </>
  );
}
