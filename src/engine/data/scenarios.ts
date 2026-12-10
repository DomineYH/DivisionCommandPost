import type { MapId, Scenario, WxDef, WxKind } from "../types";
import scn from "./scenarios.json";
import wx from "./weather.json";

export const SCENARIOS = scn as Record<MapId, Scenario>;
export const WX = wx as Record<WxKind, WxDef>;
