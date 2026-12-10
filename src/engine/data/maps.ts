import { prepMap } from "../hex";
import type { EngineMap, MapId, RawMap } from "../types";
import baek from "./maps/baek.json";
import dabu from "./maps/dabu.json";
import hoeng from "./maps/hoeng.json";

export const RAW_MAPS = [dabu, baek, hoeng] as RawMap[];
export const MAPS = Object.fromEntries(RAW_MAPS.map((m) => [m.id, prepMap(m)])) as Record<MapId, EngineMap>;
