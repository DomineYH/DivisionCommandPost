import { ko } from "@/messages/ko";
import shell from "@/styles/shell.module.css";

export default function BattlePage() {
  return (
    <div className={shell.fullWidth}>
      <h1>{ko.battle.title}</h1>
    </div>
  );
}
