import { prepMap } from "../hex";
import type { EngineMap, MapId, RawMap } from "../types";
import baek from "../../../docs/research/data/maps/baek.json";
import dabu from "../../../docs/research/data/maps/dabu.json";
import hoeng from "../../../docs/research/data/maps/hoeng.json";

export const RAW_MAPS = [dabu, baek, hoeng] as RawMap[];
export const MAPS = Object.fromEntries(RAW_MAPS.map((m) => [m.id, prepMap(m)])) as Record<MapId, EngineMap>;
