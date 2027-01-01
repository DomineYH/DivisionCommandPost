import { ApiError, type Board, type CreateRoomRequest, type GameApi, type MatchKind, type RoomSettings, type Speed } from "@/api";
import { features } from "@/components/features";
import { ko } from "@/messages/ko";

// 전투를 만드는 자리의 말
const { errors, noRooms } = ko.lobby;
export const words = features.rooms ? ko.lobby : { ...ko.lobby, ...noRooms, errors: { ...errors, invalid_request: noRooms.invalidRequest } };

export const KINDS: readonly MatchKind[] = ["ranked", "friendly", "practice", "league", "solo"];

// 방 유형이 정하는 순위표 (#9, #17). 친선전·연습전은 반영하지 않는다
export const BOARD_OF: Record<MatchKind, Board | null> = {
  ranked: "pvp",
  friendly: null,
  practice: null,
  league: "ai_league",
  solo: "vs_builtin",
};

export const DEFAULT_SPEED: Speed = 2;

// 대전 배속은 ×1·×2·×5, ×10은 혼자 연습만 (#10)
export const speedsFor = (kind: MatchKind): Speed[] => (kind === "solo" ? [1, 2, 5, 10] : [1, 2, 5]);

export const DEFAULT_CREDITS: RoomSettings["credits"] = 100;

// 리그전은 표준 편성(97~99크레딧)만 쓰므로 80으로는 방어측이 편성을 낼 수 없다
export const creditsFor = (kind: MatchKind): RoomSettings["credits"][] => (kind === "league" ? [100, 130] : [80, 100, 130]);

export const boardText = (kind: MatchKind) => {
  const board = BOARD_OF[kind];
  return board ? `${ko.lobby.boardOf} ${ko.lobby.boards[board]}` : ko.lobby.noBoard;
};

// 화면에는 오류 코드에 맞춘 고정 문구만 그린다
export function lobbyError(e: unknown): string {
  const t = words.errors;
  if (e instanceof ApiError && e.code in t) return t[e.code as keyof typeof t];
  return t.generic;
}

// 한 방의 자리 수. 혼자 연습과 연습전은 한 사용자가 양 진영을 맡는다
export const capacity = (kind: MatchKind) => (kind === "solo" || kind === "practice" ? 1 : 2);

// 요청 중 다른 화면으로 옮겼으면 응답이 와도 옮기지 않는다(#29 SignInPanel과 같은 방식)
export async function thenIfStillHere<T>(call: Promise<T>, next: (value: T) => void) {
  const here = window.location.pathname;
  const value = await call;
  if (window.location.pathname === here) next(value);
}

// 방 없이 1인 대전을 만들고 갈 화면을 준다. 끝나지 않은 전투가 있으면 그것의 지금 단계로 간다
export async function soloPath(api: GameApi, { mapId, season, speed, credits, sides }: CreateRoomRequest): Promise<string> {
  const { matchId, resumed } = await api.createSolo({ mapId, season, speed, credits, sides });
  const match = `match=${encodeURIComponent(matchId)}`;
  if (!resumed) return `/army?${match}`;
  const { phase } = await api.sync(matchId);
  return `/${phase === "loadout" ? "army" : "battle"}?${match}&resumed=1`;
}
