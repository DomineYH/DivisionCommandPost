//! What each side has been shown of the enemy, by hand. `tests/parity.rs` compares it with the TypeScript one.

use super::kit::*;
use crate::sight::refresh;
use crate::state::*;

/// Shows the units in `seen` at each minute, each time as of the one before.
fn shown(times: &[(i32, &[(UnitIx, Hex)])]) -> Sight {
    let (mut sight, mut last) = (Sight::default(), 0);
    for (minute, seen) in times {
        let now = minute * 4;
        let mem: Vec<_> = seen.iter().map(|&(unit, idx)| (unit, Mem { idx, t: now, ident: None })).collect();
        refresh(&mut sight, mem.iter().map(|(unit, c)| (*unit, c)), &[false; 44 * 30], last, now);
        last = now;
    }
    sight
}

fn contact(unit: UnitIx, no: ContactNo, idx: Hex) -> Contact {
    Contact { unit, no, idx, ident: None }
}

/// The same battle shown every minute and every other minute. A unit that is out of sight between two times is the same
/// contact only to the side that was not shown anything then.
#[test]
fn numbers_and_ghosts_go_by_the_times_of_showing() {
    let (a, b, c) = (0, 1, 2);
    let start: (i32, &[_]) = (0, &[(a, hex(10, 3))]);
    let end: (i32, &[_]) = (2, &[(a, hex(11, 3)), (c, hex(12, 3))]);

    let every = shown(&[start, (1, &[(b, hex(18, 3))]), end]);
    assert_eq!(every.contacts, [contact(a, 3, hex(11, 3)), contact(c, 4, hex(12, 3))]);
    assert_eq!(every.ghosts, [Ghost { idx: hex(10, 3), t: 0 }, Ghost { idx: hex(18, 3), t: 4 }]);
    assert_eq!(every.issued, 4);

    let other = shown(&[start, end]);
    assert_eq!(other.contacts, [contact(a, 1, hex(11, 3)), contact(c, 2, hex(12, 3))]);
    assert_eq!(other.ghosts, []);
    assert_eq!(other.issued, 2);
}

#[test]
fn a_ghost_is_as_old_as_the_last_time_it_was_shown() {
    let at = hex(14, 15);
    let sight = shown(&[(10, &[(0, at)]), (20, &[(0, at)]), (30, &[])]);
    assert_eq!((sight.contacts, sight.ghosts), (vec![], vec![Ghost { idx: at, t: 80 }]));
}
