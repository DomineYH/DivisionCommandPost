//! Rule data types: units, nations, scenarios, weather and battle maps. Enum numbers are pinned; new values go last.

use crate::canon::{canon_enum, canon_struct};
use crate::decode::state_struct;
use crate::fx::Fx;

canon_enum! {
    pub enum Side {
        Attacker = 0,
        Defender = 1,
    }
    pub enum NationId {
        Rok = 0,
        Kpa = 1,
        Pva = 2,
        Ija = 3,
    }
    pub enum MapId {
        Dabu = 0,
        Baek = 1,
        Hoeng = 2,
    }
    pub enum UnitKind {
        Inf = 0,
        Art = 1,
        Mor = 2,
        Arm = 3,
        Rec = 4,
        Eng = 5,
        At = 6,
        Hq = 7,
    }
    /// The digits of `RawMap::ter`.
    pub enum Terrain {
        Plain = 0,
        Hill = 1,
        Mountain = 2,
        River = 3,
        Sea = 4,
    }
    pub enum Mobility {
        Foot = 0,
        Truck = 1,
        Horse = 2,
        Track = 3,
    }
    pub enum WxKind {
        Clear = 0,
        Cloud = 1,
        Rain = 2,
        Storm = 3,
        Snow = 4,
        Fog = 5,
    }
}

/// The order in which sides are visited and stored.
pub const SIDES: [Side; 2] = [Side::Attacker, Side::Defender];

impl Side {
    pub fn foe(self) -> Side {
        match self {
            Side::Attacker => Side::Defender,
            Side::Defender => Side::Attacker,
        }
    }
}

impl Terrain {
    pub fn is_land(self) -> bool {
        !matches!(self, Terrain::River | Terrain::Sea)
    }
}

canon_struct! {
    /// One line of a nation's table of organization.
    pub struct UnitItem {
        pub id: &'static str,
        pub n: &'static str,
        pub un: &'static str,
        pub t: UnitKind,
        pub sz: &'static str,
        /// Units per pick: a regiment is three battalions.
        pub cnt: u8,
        pub men: i32,
        /// Attack against men, attack against armor, defense.
        pub sa: Fx,
        pub ha: Fx,
        pub df: Fx,
        pub arm: u8,
        pub mv: Mobility,
        /// Speed on roads and cross-country, km/h.
        pub vr: Fx,
        pub vo: Fx,
        /// Emplacement time, minutes.
        pub emp: i32,
        /// Spotting and firing range, hexes.
        pub spot: i32,
        pub rng: i32,
        pub fp: Fx,
        pub ammo: i32,
        pub cost: i32,
        pub max: u8,
        pub d: &'static str,
    }

    pub struct Nation {
        pub key: NationId,
        pub name: &'static str,
        pub force: &'static str,
        pub era: &'static str,
        pub div: &'static str,
        pub regs: &'static [&'static str],
        pub night: Fx,
        pub supply: Fx,
        pub stealth: i32,
        pub mtnf: Fx,
        pub nmove: bool,
        pub hold: i32,
        /// For the balance of the game, not from history (#88): the credits of a defender in percent of those of the match,
        /// and the points that an attacker has from the start.
        pub def_credit_pct: i32,
        pub atk_points: i32,
        pub blurb: &'static str,
        pub traits: &'static [&'static str],
        pub items: &'static [UnitItem],
        /// Purchase order of the built-in AI, as indices into `items`.
        pub ai: &'static [u8],
    }

    pub struct Climate {
        pub hi: i32,
        pub lo: i32,
        pub wet: Fx,
        pub keep: Fx,
        pub heavy: Fx,
        pub fog: Fx,
        pub txt: &'static str,
    }

    pub struct Scenario {
        /// Year, month, day.
        pub date: [i32; 3],
        /// Hour at which the battle starts, a multiple of three: the weather turns keep to the clock.
        pub start: u8,
        /// Night starts at hour `nf` and ends at hour `nt`.
        pub nf: u8,
        pub nt: u8,
        pub snow: bool,
        pub pair: [NationId; 2],
        pub clim: Climate,
        pub hist: &'static str,
    }

    pub struct WxDef {
        pub n: &'static str,
        pub spot: Fx,
        pub art: Fx,
    }

    pub struct Objective {
        pub n: &'static str,
        pub q: i32,
        pub r: i32,
        pub vp: i32,
    }

    pub struct RawMap {
        pub id: MapId,
        pub name: &'static str,
        pub sub: &'static str,
        pub date: &'static str,
        pub cols: i32,
        pub rows: i32,
        pub el: &'static [i16],
        /// One digit per hex: terrain, stream, road.
        pub ter: &'static str,
        pub st: &'static str,
        pub rd: &'static str,
        pub objs: &'static [Objective],
        pub towns: &'static [(i32, i32)],
    }
}

state_struct! {
    /// Weather of one three-hour turn starting at hour `h`.
    pub struct Wx {
        pub k: WxKind,
        pub temp: i32,
        pub h: u8,
    }
}
