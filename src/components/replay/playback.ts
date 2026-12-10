// 재생 위치·재생 여부·끌기 중 표시 위치. 동작은 들어온 순서대로 적용되므로, 멈춤 뒤에 처리되는 진행(tick)은 아무것도 바꾸지 않는다.
export type Playback = { duration: number; at: number; playing: boolean; draft: number | null };
export type PlaybackAction =
  | { type: "tick"; minutes: number }
  | { type: "play" }
  | { type: "pause" }
  | { type: "seek"; at: number } // 끄는 중이면 표시 위치만, 아니면 재생 위치
  | { type: "grab" } // 시간 막대를 포인터로 잡음
  | { type: "release" }; // 놓음: 표시 위치를 재생 위치로

export const startPlayback = (duration: number): Playback => ({ duration, at: 0, playing: false, draft: null });
export const isRunning = (p: Playback) => p.playing && p.draft === null;

// 모든 전이 뒤에 지키는 불변식: 재생 위치가 끝이면 재생 중이 아니다(끝에서 막대를 뒤로 옮겨도 저절로 돌지 않게)
export function playback(p: Playback, a: PlaybackAction): Playback {
  const next = step(p, a);
  return next.playing && next.at >= next.duration ? { ...next, playing: false } : next;
}

function step(p: Playback, a: PlaybackAction): Playback {
  switch (a.type) {
    case "tick":
      return isRunning(p) ? { ...p, at: Math.min(p.duration, p.at + a.minutes) } : p;
    case "play":
      return { ...p, playing: true }; // 끝에서는 불변식이 다시 내린다: 되감지 않고, 막대로 옮긴 뒤 재생한다
    case "pause":
      return { ...p, playing: false };
    case "seek":
      return p.draft === null ? { ...p, at: a.at } : { ...p, draft: a.at };
    case "grab":
      return { ...p, draft: p.at };
    case "release":
      return p.draft === null ? p : { ...p, at: p.draft, draft: null };
  }
}
