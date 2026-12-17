//! What each side has been shown of the enemy: numbered contacts, their ghosts and the losses it saw (`refresh` and
//! `recordLosses` in `src/api/fake/fog.ts`). Everything comes from the side's ledger, never from where the enemy is now.

use crate::coef::{GHOST_MIN, TICKS_PER_MIN};
use crate::fx::Fx;
use crate::state::{Contact, Ghost, Mem, Sight, State, UnitIx};
use crate::types::{SIDES, Side};

/// Brings what both sides have been shown up to the present minute. `lost` has the losses of every unit when it began.
pub fn update(s: &mut State, lost: &[Fx]) {
    for side in SIDES {
        let k = side as usize;
        let mut sight = std::mem::take(&mut s.sight[k]);
        count_losses(&mut sight, s, side, lost);
        refresh(&mut sight, observed(s, side), &s.vis[k], s.t - TICKS_PER_MIN, s.t);
        s.sight[k] = sight;
    }
}

/// The ledger entries that make contacts: a unit routed in this minute is still observed, but no contact.
pub fn observed(s: &State, side: Side) -> impl Iterator<Item = (UnitIx, &Mem)> {
    s.mem[side as usize].iter().filter(|(e, _)| s.units[*e as usize].alive).map(|(e, c)| (*e, c))
}

/// Shows a side what it observes at tick `now`, `last` being the tick when it was last shown anything. A contact keeps its
/// number from one time to the next; one that is gone leaves a ghost as of `last`.
pub fn refresh<'a>(sight: &mut Sight, observed: impl Iterator<Item = (UnitIx, &'a Mem)>, vis: &[bool], last: i32, now: i32) {
    let mut seen: Vec<(UnitIx, &Mem)> = observed.collect();
    // New numbers go by hex, so that they do not tell the order of the enemy's units.
    seen.sort_by_key(|(_, c)| c.idx);
    let before = std::mem::take(&mut sight.contacts);
    for (unit, c) in seen {
        let no = before.iter().find(|x| x.unit == unit).map_or_else(
            || {
                sight.issued += 1;
                sight.issued
            },
            |x| x.no,
        );
        sight.contacts.push(Contact { unit, no, idx: c.idx, ident: c.ident.clone() });
    }
    let gone = before.iter().filter(|x| sight.contacts.iter().all(|c| c.unit != x.unit));
    sight.ghosts.extend(gone.map(|x| Ghost { idx: x.idx, t: last }));
    sight.ghosts.retain(|x| now - x.t <= GHOST_MIN * TICKS_PER_MIN && !vis[x.idx as usize]);
}

/// Adds what the enemy units under observation lost in this minute. `before` has the losses of every unit at its start.
pub fn count_losses(sight: &mut Sight, s: &State, side: Side, before: &[Fx]) {
    for (e, (u, before)) in s.units.iter().zip(before).enumerate() {
        if u.side != side && s.seen[side as usize][e] > 0 {
            sight.seen_loss += u.lost - *before;
        }
    }
}
