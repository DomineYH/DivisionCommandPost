export type Box = { x: number; y: number; w: number; h: number };
// 표지 중심(x, y), 라벨 크기(w, h), 표지 반 크기(r). 모두 화면 픽셀.
export type LabelRequest = { x: number; y: number; w: number; h: number; r: number };
// 표지 중심에서 라벨 왼쪽 위까지. leader면 멀리 옮긴 자리라 지시선을 긋는다.
export type Placement = { dx: number; dy: number; leader: boolean };

const NEAR = 6; // 후보 앞 여섯은 표지에 붙은 자리, 뒤 넷은 떨어진 자리

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

function candidates({ w, h, r }: LabelRequest): [number, number][] {
  const o = r + 3;
  return [
    [o, -h / 2], [-o - w, -h / 2], [-w / 2, -r - h - 6], [-w / 2, r + 10], [o, -h - 4], [o, 4],
    [o + 18, -h / 2], [-o - w - 18, -h / 2], [-w / 2, -r - h - 24], [-w / 2, r + 28],
  ];
}

// 앞의 요청부터 자리를 잡는다(우선순위는 부르는 쪽이 순서로 정한다). 겹침이 가장 적은 후보, 같으면 앞 후보.
// 잡은 라벨은 다음 라벨의 장애물이 된다. 상자는 CELL 격자에 넣어 가까운 것만 비교한다.
const CELL = 64;

export function placeLabels(reqs: LabelRequest[], obstacles: Box[]): Placement[] {
  const grid = new Map<number, Box[]>();
  const cells = (b: Box, f: (key: number) => void) => {
    for (let gx = Math.floor(b.x / CELL); gx <= Math.floor((b.x + b.w) / CELL); gx++)
      for (let gy = Math.floor(b.y / CELL); gy <= Math.floor((b.y + b.h) / CELL); gy++) f(gx * 65536 + gy);
  };
  const add = (b: Box) => cells(b, (k) => (grid.get(k) ?? grid.set(k, []).get(k)!).push(b));
  const hitsOf = (b: Box) => {
    const seen = new Set<Box>();
    cells(b, (k) => grid.get(k)?.forEach((t) => overlaps(b, t) && seen.add(t)));
    return seen.size;
  };
  obstacles.forEach(add);
  return reqs.map((req) => {
    const cand = candidates(req);
    let best = 0, bestBox: Box | null = null, bestHits = Infinity;
    for (let k = 0; k < cand.length; k++) {
      const box = { x: req.x + cand[k][0], y: req.y + cand[k][1], w: req.w, h: req.h };
      const hits = hitsOf(box);
      if (hits < bestHits) [best, bestBox, bestHits] = [k, box, hits];
      if (!hits) break;
    }
    add(bestBox!);
    return { dx: cand[best][0], dy: cand[best][1], leader: best >= NEAR };
  });
}
