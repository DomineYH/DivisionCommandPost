//! Paths past the enemies that a side knows of.

use super::kit::*;
use crate::battle::Battle;
use crate::hex::dist;
use crate::path::{path_around, path_to};
use crate::state::*;
use crate::types::Side::Attacker;

/// `u1` at (24, 4), with contacts of the attacker at `known`.
fn with_contacts(known: &[Hex]) -> Battle {
    let mut b = mini(&[(Attacker, "reg", 24, 4)], MANUAL);
    edit(&mut b, |s| (10..).zip(known).for_each(|(e, &idx)| s.mem[0].set(e, Mem { idx, t: 0, ident: None })));
    b
}

/// The distance at which a path passes the nearest of `known`.
fn clearance(b: &Battle, path: &[Hex], known: &[Hex]) -> i32 {
    path.iter().flat_map(|&i| known.iter().map(move |&c| dist(b.map(), i, c))).min().unwrap()
}

/// A line of contacts with a gap. The usual path takes the gap, the one around goes past the end of the line.
#[test]
fn a_path_around_keeps_farther_from_contacts_than_the_usual_one() {
    let known: Vec<Hex> = (19..=29).filter(|&q| q != 24).map(|q| hex(q, 8)).collect();
    let (b, to) = (with_contacts(&known), hex(24, 12));
    let usual = path_to(&b.env, &b.s, 0, to, false).unwrap();
    let around = path_around(&b.env, &b.s, 0, to, false).unwrap();
    assert_eq!((usual.last(), around.last()), (Some(&to), Some(&to)));
    assert_eq!(clearance(&b, &usual, &known), 1);
    assert!(clearance(&b, &around, &known) >= 2);
}

/// A row of contacts across the whole map, open in one hex.
#[test]
fn a_path_around_goes_beside_contacts_if_there_is_no_other_way() {
    let known: Vec<Hex> = (0..44).filter(|&q| q != 24).map(|q| hex(q, 8)).collect();
    let b = with_contacts(&known);
    let around = path_around(&b.env, &b.s, 0, hex(24, 12), false).unwrap();
    assert!(around.contains(&hex(24, 8)));
}

#[test]
fn a_path_around_to_a_contact_stops_before_it() {
    let to = hex(24, 12);
    let b = with_contacts(&[to]);
    assert_eq!(path_around(&b.env, &b.s, 0, to, false), None);
    let around = path_around(&b.env, &b.s, 0, to, true).unwrap();
    assert_eq!(dist(b.map(), *around.last().unwrap(), to), 1);
}
