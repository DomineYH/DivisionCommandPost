// 날씨와 밤낮. 데모 [Demo:287–303, 356].
import { SCENARIOS, WX } from "./data/scenarios";
import { cos } from "./num";
import { rand } from "./rng";
import type { Game, Scenario, Wx, WxKind } from "./types";

// 데모 genWeather의 평년(climate) 경로. '맑음 고정'·'악천후'는 방 설정에 없어 옮기지 않는다.
export function genWeather(scn: Scenario, s: { rng: number }, turns: number): Wx[] {
  const c = scn.clim, out: Wx[] = []; let wet = false;
  for (let i = 0; i < turns; i++) {
    const h = (6 + 3 * i) % 24, f = 0.5 - 0.5 * cos(2 * Math.PI * (h - 3) / 24);
    let temp = c.lo + (c.hi - c.lo) * f + (rand(s) - 0.5) * 2, k: WxKind = "clear";
    wet = rand(s) < (wet ? c.keep : c.wet);
    if (wet) { temp -= 3; k = temp <= 1 ? "snow" : (rand(s) < c.heavy ? "storm" : "rain"); }
    else if ((h === 3 || h === 6) && rand(s) < c.fog) k = "fog";
    else if (rand(s) < 0.35) k = "cloud";
    out.push({ k, temp: Math.round(temp), h });
  }
  return out;
}

export function setEnv(g: Game) { const h = (6 + Math.floor(g.t / 60)) % 24, s = SCENARIOS[g.map.id]; g.hour = h; g.wx = g.weather[Math.min(g.weather.length - 1, Math.floor(g.t / 180))]; g.night = h >= s.nf || h < s.nt; }

export const wxOf = (g: Game) => WX[g.wx.k];
