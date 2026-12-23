//! Every coefficient written into the rules, in one table. The values are those of `src/engine`; each comment names the
//! line they come from. These paths, here and in the other files, are those of 52564b3, the last commit that has the
//! TypeScript engine. Values of a nation or a unit (night, supply, stealth, speed, ...) are data, not coefficients.
//!
//! Units: `i64` percentages are exact hundredths for the step cost, which is a fraction and not an `Fx` (ADR 0001,
//! decision 1). Names ending in `_MIN` that hold a time are minutes; `_ENT` thresholds are entrenchment minutes.

use crate::fx::Fx;

const fn pct(n: i64) -> Fx {
    Fx::ratio(n, 100)
}

/// Movement runs in quarter minutes (battle.ts:83).
pub const TICKS_PER_MIN: i32 = 4;

// Step cost, hundredths unless named otherwise (move.ts).
/// Minutes to cross one hex (500 m) at 1 km/h (:25).
pub const HEX_MIN_AT_1KMH: i64 = 30;
/// Fording a river off the road, on foot (:14).
pub const RIVER_FOOT_MIN: i64 = 60;
/// Speed on a road (:16).
pub const ROAD_STORM: i64 = 70;
pub const ROAD_RAIN: i64 = 90;
pub const ROAD_SNOW: i64 = 75;
pub const ROAD_NIGHT: i64 = 80;
/// Speed off the road by mobility, then plain, hill, mountain; 0 is impassable. Infantry in the mountains uses its
/// nation's `mtnf` instead (:18).
pub const OFF_TER: [[i64; 3]; 4] = [[100, 80, 0], [100, 50, 0], [100, 70, 0], [100, 55, 0]];
/// Speed off the road by mobility, then rain, storm (:20).
pub const OFF_WET: [[i64; 2]; 4] = [[90, 75], [60, 40], [60, 40], [80, 60]];
/// Speed off the road on snow, for trucks and horses and for the others (:22).
pub const OFF_SNOW_WHEEL: i64 = 60;
pub const OFF_SNOW: i64 = 80;
/// Speed off the road at night, for a nation that marches at night and for the others (:23).
pub const OFF_NIGHT_NMOVE: i64 = 90;
pub const OFF_NIGHT: i64 = 67;
/// Minutes per metre climbed: foot and horse, vehicles, and the share that remains on a road (:26).
pub const CLIMB_FOOT: i64 = 10;
pub const CLIMB_VEHICLE: i64 = 3;
pub const CLIMB_ROAD: i64 = 50;
/// Minutes to cross a stream off the road (:27).
pub const STREAM_FOOT_MIN: i64 = 8;
pub const STREAM_MIN: i64 = 15;
/// A step costs this many times more next to a known enemy (:45) or in contact (:65).
pub const CONTACT_MULT: i64 = 2;
/// The same for a unit that infiltrates: next to a known enemy, and two hexes from one. Values of the game, not of a source.
pub const AROUND_MULT: [i64; 2] = [4, 2];

// Movement (move.ts).
/// Walking into an unseen enemy: strength lost, its random part, organization lost, minutes the enemy stays identified (:60).
pub const AMBUSH_LOSS: Fx = Fx::from_int(3);
pub const AMBUSH_LOSS_SPREAD: i64 = 4;
pub const AMBUSH_ORG: Fx = Fx::from_int(18);
pub const AMBUSH_ID_MIN: i32 = 30;
/// A unit at or below this strength is routed (:74, combat.ts:51,54,57,76, support.ts:39).
pub const BREAK_STR: Fx = Fx::from_int(12);

// Orders (orders.ts).
/// Limbering up takes half the emplacement time, so two ticks per minute of it (:10).
pub const LIMBER_TICKS_PER_EMP: i32 = 2;
/// Least ammunition and distance for a fire mission (:25).
pub const FIRE_MIN_AMMO: Fx = Fx::ONE;
pub const FIRE_MIN_DIST: i32 = 2;
/// Minutes before the first round: final protective fire, observed, unobserved (:27).
pub const FIRE_DELAY_FPF: i32 = 1;
pub const FIRE_DELAY_SEEN: i32 = 3;
pub const FIRE_DELAY_BLIND: i32 = 6;
/// Minutes of fire for effect (:27).
pub const FIRE_ROUNDS_FPF: i32 = 4;
pub const FIRE_ROUNDS: i32 = 5;
/// Patrol range of reconnaissance and infantry units (:28), and the pace of a patrol (:31).
pub const PATROL_RANGE_REC: i32 = 8;
pub const PATROL_RANGE_INF: i32 = 4;
pub const PATROL_MIN_PER_HEX: i32 = 10;

// Vision (vision.ts).
/// Spotting range at night, and its floor (:8).
pub const SPOT_NIGHT: Fx = Fx::HALF;
pub const SPOT_MIN: i32 = 1;
/// Entrenchment that hides a unit and shows in the ledger: level 2 (:9, :40).
pub const CONCEAL_ENT: i32 = 360;
/// Firing exposes a unit by this many hexes for this long (:10).
pub const EXPOSE_FIRED: i32 = 3;
pub const EXPOSE_FIRED_MIN: i32 = 10;
/// Every full step of height above the target adds one hex, up to the maximum (:17, :20, :27).
pub const HEIGHT_STEP_M: i32 = 100;
pub const HEIGHT_MAX: i32 = 2;
/// Minutes a ghost lasts (:33).
pub const GHOST_MIN: i32 = 90;
/// Men of an identified contact: the smallest figure and the rounding (:40).
pub const AP_MIN: i32 = 50;
pub const AP_STEP: i32 = 100;
/// Minutes a unit in contact stays identified (:44).
pub const CONTACT_ID_MIN: i32 = 3;

// Combat (combat.ts).
/// Effectiveness at no organization, and what full organization adds (:11).
pub const EFF_BASE: Fx = pct(45);
pub const EFF_ORG: Fx = pct(55);
/// Attack against armor class 2 (:16), in a storm or snow (:17), of armor into rough ground (:18).
pub const VS_HEAVY_ARMOR: Fx = pct(75);
pub const ATK_BAD_WX: Fx = pct(90);
pub const ARMOR_INTO_ROUGH: Fx = pct(80);
/// Attack up a slope of more than `UPHILL_M`, and out of a river (:19).
pub const UPHILL_M: i32 = 80;
pub const ATK_UPHILL: Fx = pct(80);
pub const ATK_FROM_RIVER: Fx = pct(60);
/// Attack gained per friendly maneuver unit beside the target, and how many count (:21).
pub const SUPPORT_EACH: Fx = pct(10);
pub const SUPPORT_MAX: i64 = 3;
/// Defense by terrain (plain, hill, mountain, river) and what a town adds (:22), per entrenchment level (:23).
pub const DEF_TER: [Fx; 4] = [Fx::ONE, pct(130), pct(160), pct(80)];
pub const DEF_TOWN: Fx = pct(25);
pub const DEF_ENT: Fx = pct(20);
/// Defense of an unarmored unit against armor: floor, and the divisor of its anti-armor value (:24).
pub const ARMOR_VS_SOFT: Fx = pct(55);
pub const ARMOR_VS_SOFT_DIV: i64 = 8;
/// Floor of the defense in the ratio (:25).
pub const D_MIN: Fx = pct(5);
/// Retreat: distance when no enemy is known (:33), weights of distance, adjacent enemies and rows (:35), least score (:37).
pub const RETREAT_FAR: i32 = 99;
pub const RETREAT_DIST: i32 = 3;
pub const RETREAT_ADJ: i32 = 2;
pub const RETREAT_ROW: Fx = Fx::HALF;
pub const RETREAT_MIN: Fx = Fx::from_int(3);
/// Losses and recovery are given per hour and applied per minute (:43, :59, support.ts:65,67).
pub const MIN_PER_HOUR: i64 = 60;
/// Intensity of an assault and its random part (:43).
pub const ASSAULT_K: Fx = pct(80);
pub const ASSAULT_K_SPREAD: Fx = pct(40);
/// Minutes between final protective fires of one battery (:46).
pub const FPF_EVERY_MIN: i32 = 20;
/// Strength lost at ratio 1, floor and ceiling: defender (:47) and attacker (:48).
pub const DEF_LOSS: Fx = Fx::from_int(7);
pub const DEF_LOSS_MIN: Fx = Fx::ONE;
pub const DEF_LOSS_MAX: Fx = Fx::from_int(35);
pub const ATK_LOSS: Fx = pct(750);
pub const ATK_LOSS_MIN: Fx = Fx::ONE;
pub const ATK_LOSS_MAX: Fx = Fx::from_int(30);
pub const ASSAULT_LOSS_SCALE: Fx = pct(60);
/// Organization lost, the part that grows with the ratio, and the ratio's ceiling (:47, :48).
pub const DEF_ORG: Fx = Fx::from_int(10);
pub const DEF_ORG_R: i64 = 12;
pub const ATK_ORG: Fx = Fx::from_int(6);
pub const ATK_ORG_R: i64 = 8;
pub const R_CAP: Fx = Fx::from_int(3);
/// Chance to retreat in spite of holding: ratio where it starts, and its slope (:52).
pub const ROUT_R: Fx = pct(180);
pub const ROUT_P: Fx = pct(3);
/// Strength and organization lost by a unit that cannot retreat (:54).
pub const STAND_LOSS: Fx = pct(150);
pub const STAND_ORG: Fx = Fx::HALF;
/// An assault stops below this organization (:56).
pub const ATTACK_QUIT_ORG: Fx = Fx::from_int(22);
/// Skirmish of adjacent units: intensity, and the scale of the organization lost (:59).
pub const SKIRMISH_K: Fx = pct(15);
pub const SKIRMISH_ORG: Fx = Fx::HALF;
/// Minutes between new paths of an attack (:68).
pub const REPLAN_MIN: i32 = 5;

// Artillery (support.ts).
/// Worth of a target: artillery, armor, entrenched, moving, unidentified (:17).
pub const TGT_ART: Fx = pct(130);
pub const TGT_ARM: Fx = pct(50);
pub const TGT_ENT: Fx = pct(10);
pub const TGT_ENT_LEVELS: i64 = 2;
pub const TGT_MOVING: Fx = pct(70);
pub const TGT_UNKNOWN: Fx = pct(70);
/// Worth of a target beside a friendly unit and on an objective (:19).
pub const TGT_ADJ: Fx = pct(180);
pub const TGT_OBJ: Fx = pct(150);
/// Worth that may use the reserve (:21), and the reserve (:44).
pub const TGT_URGENT: Fx = pct(150);
pub const AMMO_RESERVE: Fx = Fx::from_int(3);
/// Chance per minute that firing reveals the battery, and for how long (:34).
pub const REVEAL_P: Fx = pct(6);
pub const REVEAL_MIN: i32 = 15;
/// Share of a shell's effect by terrain, in a town, taken per entrenchment level, on armor, on a moving unit (:37).
pub const COVER_TER: [Fx; 4] = [Fx::ONE, pct(90), pct(80), Fx::ONE];
pub const COVER_TOWN: Fx = pct(85);
pub const COVER_ENT: Fx = pct(12);
pub const COVER_ARMOR: Fx = pct(35);
pub const COVER_MOVING: Fx = pct(115);
/// Effect of one minute of fire: `fp * A * B / ROUNDS`, unobserved share, random part, organization per strength (:38).
pub const SHELL_A: Fx = pct(90);
pub const SHELL_B: Fx = pct(75);
pub const SHELL_ROUNDS: i64 = 5;
pub const SHELL_BLIND: Fx = pct(35);
pub const SHELL_BASE: Fx = pct(70);
pub const SHELL_SPREAD: Fx = pct(60);
pub const SHELL_ORG: Fx = pct(220);
/// Minutes between missions (:41).
pub const COOL_MIN: i32 = 2;

// Patrols (support.ts).
/// Radius a patrol searches (:51).
pub const PATROL_RADIUS_REC: i32 = 2;
pub const PATROL_RADIUS: i32 = 1;
/// Chance to find a unit, and what distance, stealth, night and weather that spots below `PATROL_WX_SPOT` take off (:52).
pub const PATROL_P_REC: Fx = pct(90);
pub const PATROL_P: Fx = pct(70);
pub const PATROL_P_DIST: Fx = pct(12);
pub const PATROL_P_STEALTH: Fx = pct(12);
pub const PATROL_P_NIGHT: Fx = pct(15);
pub const PATROL_P_WX: Fx = pct(10);
pub const PATROL_WX_SPOT: Fx = pct(60);
/// Minutes a found unit stays identified (:52).
pub const PATROL_ID_MIN: i32 = 30;
/// Chance that a patrol is caught, and the strength and organization it costs (:53).
pub const PATROL_CAUGHT_P: Fx = pct(20);
pub const PATROL_CAUGHT_LOSS: Fx = Fx::from_int(4);
pub const PATROL_CAUGHT_ORG: Fx = Fx::from_int(6);

// Recovery (support.ts).
/// Harsh weather: at or below, at or above, degrees Celsius (:59).
pub const HARSH_COLD: i32 = -8;
pub const HARSH_HOT: i32 = 33;
/// A unit is fighting for this long after its last fight or hit (:63).
pub const FIGHT_MIN: i32 = 10;
/// Organization per hour: on the move, at rest, near headquarters, in harsh weather (:64).
pub const REC_MOVING: i64 = 2;
pub const REC_REST: i64 = 5;
pub const REC_HQ: i64 = 1;
pub const REC_HARSH: i64 = -1;
pub const HQ_RANGE: i32 = 10;
/// Entrenchment minutes gained per minute, alone and with engineers; per level; at most (:66).
pub const ENT_PER_MIN: i32 = 1;
pub const ENT_ENG: i32 = 2;
pub const ENT_LEVEL: i32 = 180;
pub const ENT_MAX: i32 = 540;

// Built-in AI (ai.ts).
/// How far a free hex may be from the one wanted (:18).
pub const FREE_NEAR: i32 = 6;
/// Worth of an objective, in tenths: value, distance, units already sent (:30).
pub const ASSIGN_VP: i32 = 30;
pub const ASSIGN_DIST: i32 = 5;
pub const ASSIGN_CNT: i32 = 25;
/// Organization and entrenchment assumed for a contact (:40).
pub const SEEN_ORG: Fx = Fx::from_int(100);
pub const SEEN_ENT: i32 = 360;
/// Ratio needed to attack: attacker, defender (:53).
pub const THR_ATK: Fx = pct(85);
pub const THR_DEF: Fx = pct(125);
/// What a preference for or against attacks by night makes of the ratio needed (:53).
pub const THR_NIGHT_STRONG: Fx = pct(75);
pub const THR_NIGHT_WEAK: Fx = pct(115);
pub const THR_DAY_STRONG: Fx = pct(115);
/// What each wait takes off the ratio needed, and its floor (:54).
pub const THR_WAIT: Fx = pct(10);
pub const THR_MIN: Fx = Fx::HALF;
/// Distance of an enemy that makes a unit fall back, and by how many rows: artillery (:56), headquarters (:62), reconnaissance (:64).
pub const EVADE_ART: i32 = 3;
pub const EVADE_ART_ROWS: i32 = 5;
pub const EVADE_HQ: i32 = 3;
pub const EVADE_HQ_ROWS: i32 = 5;
pub const EVADE_REC: i32 = 2;
pub const EVADE_REC_ROWS: i32 = 4;
/// Artillery follows the front beyond `NUM / DEN` of its range, to a third of it and at most 6 rows behind, if that is
/// more than 2 hexes away (:58).
pub const ART_FRONT_NUM: i32 = 6;
pub const ART_FRONT_DEN: i32 = 10;
pub const ART_BEHIND_MAX: i32 = 6;
pub const ART_BEHIND_DIV: i32 = 3;
pub const ART_MOVE_MIN: i32 = 2;
/// Fire on a ghost: ammunition that may be missing, and the chance (:59).
pub const GHOST_FIRE_AMMO: Fx = Fx::HALF;
pub const GHOST_FIRE_P: Fx = pct(12);
/// Reconnaissance: the defender's wait, the distance of an objective worth moving to, and where it stops short (:65).
pub const REC_WAIT_MIN: i32 = 120;
pub const REC_OBJ_FAR: i32 = 5;
pub const REC_STANDOFF: usize = 4;
/// Patrols of the built-in AI: range (:67, :68), random columns and their offset, rows ahead (:69).
pub const REC_PATROL: i32 = 8;
pub const REC_SCATTER: u32 = 7;
pub const REC_SCATTER_BACK: i32 = 3;
pub const REC_AHEAD: i32 = 6;
/// Break off an attack below this share of the ratio needed and this organization (:77).
pub const BREAK_R: Fx = Fx::HALF;
pub const BREAK_ORG: Fx = Fx::from_int(45);
/// Withdraw below this strength or organization, with an enemy this near, by this many rows (:78).
pub const WITHDRAW_STR: Fx = Fx::from_int(32);
pub const WITHDRAW_ORG: Fx = Fx::from_int(24);
pub const WITHDRAW_DIST: i32 = 2;
pub const WITHDRAW_ROWS: i32 = 3;
/// Anti-tank units: distance kept to the infantry, ratio needed against armor (:79).
pub const AT_FOLLOW: i32 = 3;
pub const AT_ARMOR_R: Fx = pct(110);
/// Worth of a target on an objective (:81).
pub const OBJ_BONUS: Fx = pct(115);
/// Organization and distance for retaking an objective (:88), organization for returning to the post (:89).
pub const RETAKE_ORG: Fx = Fx::from_int(45);
pub const RETAKE_DIST: i32 = 7;
pub const RETURN_ORG: Fx = Fx::from_int(50);
/// Waits after which a unit moves on past an adjacent enemy (:92).
pub const WAIT_PUSH: i32 = 3;

// Battle (battle.ts, units.ts).
/// Length of a battle (:16) and its three-hour weather turns (:47).
pub const DUR_MIN: i32 = 2160;
pub const WEATHER_TURNS: i32 = 13;
/// Ticks of things that have not happened yet (:55).
pub const NEVER: i32 = -99 * TICKS_PER_MIN;
pub const NOT_SEEN: i32 = -TICKS_PER_MIN;
/// Entrenchment minutes of the defender at the start (:69).
pub const DEF_ENT_START: i32 = 540;
/// Minutes between strategic assignments and between decisions of one unit (:76).
pub const AI_ASSIGN_MIN: i32 = 30;
pub const AI_THINK_MIN: i32 = 10;
/// Enemy losses worth one point (:90).
pub const SCORE_MEN: i64 = 800;
/// A rout costs the men left, divided by this (units.ts:21).
pub const ROUT_BONUS_DIV: i64 = 2;

// Weather (weather.ts).
/// Hour the battle starts (:11, :22) and minutes of one weather turn (:22).
pub const START_HOUR: i32 = 6;
pub const WEATHER_TURN_MIN: i32 = 180;
/// Width of the random part of the temperature (:12), and degrees lost to rain (:14).
pub const TEMP_SPREAD: i64 = 2;
pub const WET_COOLING: Fx = Fx::from_int(3);
/// Precipitation is snow at or below this temperature (:14).
pub const SNOW_TEMP: Fx = Fx::ONE;
/// Hours that may have fog (:15) and the chance of clouds (:16).
pub const FOG_HOURS: [u8; 2] = [3, 6];
pub const CLOUD_P: Fx = pct(35);

// Automatic deployment (deploy.ts). Offsets are columns (`_Q`), rows (`_R`) and hexes to the nearest road (`_ROAD`).
/// Last row of the attacker's zone and first row of the defender's (:30).
pub const ZONE_ATK_LAST: i32 = 3;
pub const ZONE_DEF_FIRST: i32 = 7;
/// Heights held in front of an objective worth at least this, at this distance (:56, :57).
pub const HEIGHT_VP: i32 = 3;
pub const HEIGHT_NEAR: i32 = 2;
pub const HEIGHT_FAR: i32 = 3;
/// More units than this leave one without a band of the front (:60); rows and columns a band searches (:63).
pub const BAND_SPARE: i32 = 3;
pub const BAND_ROWS: i32 = 5;
pub const BAND_COLS: i32 = 4;
/// Worth of a hex of the front, in metres of height: cover, a road beside it (:65), each friendly unit nearer than `CROWD_DIST` (:66).
pub const FRONT_COVER: i32 = 30;
pub const FRONT_ROAD: i32 = 90;
pub const FRONT_CROWD: i32 = 200;
pub const CROWD_DIST: i32 = 3;
/// The defender's other units, from the main objective or from each in turn (:71-77).
pub const DEF_SPARE_Q: i32 = 2;
pub const DEF_SPARE_R: i32 = 3;
pub const DEF_ART_GAP: i32 = 5;
pub const DEF_ART_R: i32 = 8;
pub const DEF_ART_ROAD: i32 = 4;
pub const DEF_MOR_Q: i32 = 1;
pub const DEF_MOR_R: i32 = 2;
pub const DEF_HQ_R: i32 = 11;
pub const DEF_HQ_ROAD: i32 = 5;
pub const DEF_REC_COLS: i32 = 6;
pub const DEF_REC_ROWS: i32 = 1;
pub const DEF_ARM_R: i32 = 2;
pub const DEF_ARM_ROAD: i32 = 6;
pub const DEF_AT_R: i32 = -1;
pub const DEF_AT_ROAD: i32 = 5;
/// Worth of an objective to the attacker, in tenths: value, units already sent, not this unit's turn (:80).
pub const ATK_VP: i32 = 30;
pub const ATK_CNT: i32 = 26;
pub const ATK_TURN: i32 = 3;
/// Columns between units sent to one objective, and how many stand in the first row (:80).
pub const ATK_GAP: i32 = 2;
pub const ATK_FIRST_ROW: i32 = 4;
/// The attacker's other units (:81-86).
pub const ATK_REC_Q: i32 = 1;
pub const ATK_ARM_ROAD: i32 = 30;
pub const ATK_AT_GAP: i32 = 3;
pub const ATK_AT_Q: i32 = -2;
pub const ATK_MOR_Q: i32 = -1;
pub const ATK_ART_GAP: i32 = 6;
pub const ATK_ART_ROAD: i32 = 5;
pub const ATK_HQ_ROAD: i32 = 8;
