//! What the ledger of contacts holds, from `src/engine/knowledge.test.ts`.

use super::kit::*;
use crate::fx::Fx;
use crate::state::*;
use crate::types::Side::{Attacker, Defender};
use crate::types::UnitKind;

#[test]
fn o2_ledger_entry_is_a_copy_of_the_moment_of_observation() {
    let mut b = mini(&[(Attacker, "reg", 24, 13), (Defender, "reg", 24, 11), (Defender, "reg", 24, 10)], MANUAL);
    edit(&mut b, |s| s.units[1].str = Fx::ratio(573, 10));
    b.step();
    assert_eq!(b.item(1).men, 650);
    // 650 men at 57.3 % are 372, and 400 in round hundreds.
    let ident = |ap, en| Some(Ident { br: UnitKind::Inf, ap, en, mv: false });
    let mut want = OrdMap::default();
    want.set(1, Mem { idx: hex(24, 11), t: 4, ident: ident(400, false) });
    want.set(2, Mem { idx: hex(24, 10), t: 4, ident: None });
    assert_eq!(b.s.mem[0], want);
    // The entry does not follow the unit until it is observed again.
    edit(&mut b, |s| {
        s.units[1].str = Fx::from_int(20);
        s.units[1].ent = 450;
    });
    assert_eq!(b.s.mem[0], want);
    b.step();
    assert_eq!(b.s.mem[0].get(&1), Some(&Mem { idx: hex(24, 11), t: 8, ident: ident(100, true) }));
}
