//! Small battles for the rule tests, as in `src/engine/testkit/mini.ts`.

use crate::battle::{Battle, Out, Setup, SideSetup, UnitSetup};
use crate::data::DEMO;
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

/// White Horse Hill, ROK against KPA, units `u1`, `u2`, ... then `KEEP`. The weather stays clear and nobody is dug in, so
/// that in column 24 infantry identifies up to 2 hexes, observes at 3 and sees nothing from 4; reconnaissance identifies
/// up to 6.
pub fn mini(units: &[Put], commanders: [Commander; 2]) -> Battle {
    let nations = [NationId::Rok, NationId::Kpa];
    let unit = |(i, &(side, id, q, r)): (usize, &Put)| {
        let name = format!("u{}", i + 1);
        let item = DEMO.nations[nations[side as usize] as usize].items.iter().position(|it| it.id == id).unwrap() as u8;
        UnitSetup { id: name.clone(), side, item, name, grp: String::new(), idx: Some(hex(q, r)) }
    };
    let side = |k: usize| SideSetup { nation: nations[k], commander: commanders[k] };
    let units = units.iter().chain(&KEEP).enumerate().map(unit).collect();
    let mut b = Battle::new(&DEMO, &Setup { map: MapId::Baek, seed: 1, sides: [side(0), side(1)], units }).unwrap();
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
