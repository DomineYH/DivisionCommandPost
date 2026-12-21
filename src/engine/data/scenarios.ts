import type { MapId, Scenario, WxDef, WxKind } from "../types";
import scn from "../../../docs/research/data/scenarios.json";
import wx from "../../../docs/research/data/weather.json";

export const SCENARIOS = scn as Record<MapId, Scenario>;
export const WX = wx as Record<WxKind, WxDef>;
