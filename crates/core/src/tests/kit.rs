//! Small battles for the rule tests, as in `src/engine/testkit/mini.ts`.

use crate::battle::{Battle, Out, Setup, SideSetup, UnitSetup};
use crate::canon::Canon;
use crate::data::FIXED;
use crate::probe::Matchup;
use crate::replay::Command;
use crate::state::*;
use crate::types::{MapId, NationId, Side, WxKind};
use Side::{Attacker, Defender};

const COLS: i32 = 44;
pub const MANUAL: [Commander; 2] = [Commander::Manual, Commander::Manual];
/// One battalion each in far corners, so that the battle does not end.
pub const KEEP: [Put; 2] = [(Attacker, "reg", 2, 2), (Defender, "reg", 40, 28)];

pub type Put = (Side, &'static str, i32, i32);

pub fn hex(q: i32, r: i32) -> Hex {
    (r * COLS + q) as Hex
}

/// White Horse Hill, ROK against KPA, units `u1`, `u2`, ...
pub fn place(units: &[Put], commanders: [Commander; 2], seed: u32) -> Battle {
    let nations = [NationId::Rok, NationId::Kpa];
    let unit = |(i, &(side, id, q, r)): (usize, &Put)| {
        let name = format!("u{}", i + 1);
        let item = FIXED.nations[nations[side as usize] as usize].items.iter().position(|it| it.id == id).unwrap() as u8;
        UnitSetup { id: name.clone(), side, item, name, grp: String::new(), idx: Some(hex(q, r)) }
    };
    let side = |k: usize| SideSetup { nation: nations[k], commander: commanders[k] };
    let units = units.iter().enumerate().map(unit).collect();
    Battle::new(&FIXED, &Setup { map: MapId::Baek, seed, sides: [side(0), side(1)], units }).unwrap()
}

/// The same with `KEEP` as the last units. The weather stays clear and nobody is dug in, so that in column 24 infantry
/// identifies up to 2 hexes, observes at 3 and sees nothing from 4; reconnaissance identifies up to 6.
pub fn mini(units: &[Put], commanders: [Commander; 2]) -> Battle {
    let mut b = place(&[units, &KEEP].concat(), commanders, 1);
    edit(&mut b, |s| {
        sky(s, WxKind::Clear);
        s.units.iter_mut().for_each(|u| u.ent = 0);
    });
    b
}

fn sky(s: &mut State, k: WxKind) {
    s.weather.iter_mut().for_each(|w| w.k = k);
    s.wx = s.weather[0].clone();
}

/// Fog for the whole battle: units see one hex.
pub fn fog(s: &mut State) {
    sky(s, WxKind::Fog);
}

/// Dabu-dong as in `fog.engine.test.ts`: two regiments, a battery and a reconnaissance company each, deployed automatically.
pub fn dabu(commanders: [Commander; 2]) -> Setup {
    let nations = [NationId::Rok, NationId::Kpa];
    let buy = |n: NationId, gun| {
        let count = |id| match id {
            "reg" => 2,
            "rec" => 1,
            _ => (id == gun) as u8,
        };
        FIXED.nations[n as usize].items.iter().map(|it| count(it.id)).collect()
    };
    Matchup { map: MapId::Dabu, nations, seed: 1, commanders }.deployed(&FIXED, [buy(nations[0], "m3"), buy(nations[1], "a76")])
}

/// Changes the state and forgets what has been reported so far.
pub fn edit(b: &mut Battle, f: impl FnOnce(&mut State)) {
    f(&mut b.s);
    b.out = Out::default();
}

/// Moves unit number `n` (from 1) without a march.
pub fn put(s: &mut State, n: usize, q: i32, r: i32) {
    s.units[n - 1].idx = Some(hex(q, r));
}

pub fn steps(b: &mut Battle, n: usize) {
    (0..n).for_each(|_| b.step());
}

/// A battle with what a server without delay does around it: an attack names a contact, and every minute it is aimed at
/// the hex where that contact is shown.
pub struct Served {
    pub b: Battle,
    attacks: Vec<(Side, String, ContactNo)>,
}

impl Served {
    pub fn new(b: Battle) -> Served {
        Served { b, attacks: Vec::new() }
    }

    /// Gives an order that the rules must accept.
    pub fn order(&mut self, side: Side, unit: &str, c: Command) {
        assert_eq!(self.b.apply(side, unit, &c), Ok(None));
    }

    pub fn attack(&mut self, side: Side, unit: &str, no: ContactNo) {
        let (target, toward) = self.b.resolve(side, no).unwrap();
        let target = self.b.s.units[target as usize].id.clone();
        self.order(side, unit, Command::Attack { target, toward });
        self.attacks.push((side, unit.into(), no));
    }

    pub fn step(&mut self) {
        let Served { b, attacks } = self;
        b.step();
        attacks.retain(|(side, unit, no)| {
            let known = b.resolve(*side, *no).map(|(_, idx)| idx);
            b.aim(unit, known).unwrap();
            known.is_some()
        });
    }
}

pub fn bytes(x: &impl Canon) -> Vec<u8> {
    let mut out = Vec::new();
    x.put(&mut out);
    out
}

/// What the attacker has decided and what it knows. Equal in two battles that differ only in what it cannot see. The
/// losses its missions caused are results, so they are left out.
#[derive(Clone, PartialEq, Debug)]
pub struct View {
    pub seen: Vec<u8>,
    mem: OrdMap<UnitIx, Mem>,
    ghosts: Vec<Ghost>,
    vis: Vec<bool>,
    pub units: Vec<Decision>,
}

#[derive(Clone, PartialEq, Debug)]
pub struct Decision {
    pub unit: UnitIx,
    idx: Option<Hex>,
    next: Option<Hex>,
    path: Vec<Hex>,
    order: Option<Order>,
    pub mission: Option<Mission>,
}

pub fn attacker_view(b: &Battle) -> View {
    let s = &b.s;
    let decision = |(i, u): (usize, &Unit)| Decision {
        unit: i as UnitIx,
        idx: u.idx,
        next: u.next,
        path: u.path.clone(),
        order: u.order.clone(),
        mission: u.mission.clone().map(|m| Mission { men: Default::default(), hit: Default::default(), ..m }),
    };
    let units = s.units.iter().enumerate().filter(|(_, u)| u.side == Attacker).map(decision).collect();
    View { seen: s.seen[0].clone(), mem: s.mem[0].clone(), ghosts: s.ghosts[0].clone(), vis: s.vis[0].clone(), units }
}

/// Hex digits, with `#` comments.
pub fn hex_file(text: &str) -> Vec<u8> {
    let digits = text.lines().flat_map(|l| l.split('#').next().unwrap_or("").split_whitespace());
    digits.map(|b| u8::from_str_radix(b, 16).unwrap()).collect()
}
