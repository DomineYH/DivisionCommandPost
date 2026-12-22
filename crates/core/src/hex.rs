//! Battle map preparation, distance, line of sight, clamped coordinates.

use crate::canon::canon_struct;
use crate::state::Hex;
use crate::types::{RawMap, Terrain};
use std::ops::Range;

canon_struct! {
    /// A map ready for the rules. Hex `i` is column `i % cols`, row `i / cols`.
    pub struct Map {
        pub raw: &'static RawMap,
        pub ter: Vec<Terrain>,
        pub st: Vec<u8>,
        pub rd: Vec<u8>,
        pub town: Vec<u8>,
        /// Axial coordinates.
        pub cx: Vec<i16>,
        pub cz: Vec<i16>,
        /// Neighbors on the map, in the rule order of ADR 0001.
        pub nb: Vec<Vec<u16>>,
        /// Hex of each objective, in the order of `RawMap::objs`.
        pub obj_idx: Vec<u16>,
    }
}

impl Map {
    /// Number of hexes.
    pub fn n(&self) -> usize {
        self.raw.el.len()
    }
    pub fn hexes(&self) -> Range<Hex> {
        0..self.n() as Hex
    }
    /// The hex at column `q`, row `r`, if it is on the map.
    pub fn at(&self, q: i32, r: i32) -> Option<Hex> {
        ((0..self.raw.cols).contains(&q) && (0..self.raw.rows).contains(&r)).then(|| (r * self.raw.cols + q) as Hex)
    }
    pub fn col(&self, i: Hex) -> i32 {
        i as i32 % self.raw.cols
    }
    pub fn row(&self, i: Hex) -> i32 {
        i as i32 / self.raw.cols
    }
}

const ODD: [(i32, i32); 6] = [(1, 0), (-1, 0), (0, -1), (1, -1), (0, 1), (1, 1)];
const EVEN: [(i32, i32); 6] = [(1, 0), (-1, 0), (-1, -1), (0, -1), (-1, 1), (0, 1)];

pub fn prep_map(raw: &'static RawMap) -> Map {
    let digits = |s: &str| s.bytes().map(|b| b - b'0').collect::<Vec<u8>>();
    let terrain = |b: u8| match b {
        b'0' => Terrain::Plain,
        b'1' => Terrain::Hill,
        b'2' => Terrain::Mountain,
        b'3' => Terrain::River,
        b'4' => Terrain::Sea,
        _ => panic!("no such terrain"),
    };
    let mut m = Map {
        raw,
        ter: raw.ter.bytes().map(terrain).collect(),
        st: digits(raw.st),
        rd: digits(raw.rd),
        town: vec![0; raw.el.len()],
        cx: Vec::new(),
        cz: Vec::new(),
        nb: Vec::new(),
        obj_idx: raw.objs.iter().map(|o| (o.r * raw.cols + o.q) as u16).collect(),
    };
    for &(q, r) in raw.towns {
        m.town[(r * raw.cols + q) as usize] = 1;
    }
    for r in 0..raw.rows {
        for q in 0..raw.cols {
            m.cx.push((q - r / 2) as i16);
            m.cz.push(r as i16);
            let around = if r % 2 == 1 { ODD } else { EVEN };
            let nb = around.iter().filter_map(|(dq, dr)| m.at(q + dq, r + dr)).collect();
            m.nb.push(nb);
        }
    }
    m
}

pub fn dist(m: &Map, a: Hex, b: Hex) -> i32 {
    let (a, b) = (a as usize, b as usize);
    let (dx, dz) = (m.cx[a] as i32 - m.cx[b] as i32, m.cz[a] as i32 - m.cz[b] as i32);
    dx.abs().max(dz.abs()).max((dx + dz).abs())
}

/// Line of sight, in exact rational arithmetic over the common denominator `K * N` (ADR 0001, decision 6).
pub fn los(m: &Map, a: Hex, b: Hex) -> bool {
    const K: i64 = 1_000_000;
    if a == b {
        return true;
    }
    let n = dist(m, a, b) as i64;
    let (a, b) = (a.min(b) as usize, a.max(b) as usize);
    let den = K * n;
    let (ea, eb) = (m.raw.el[a] as i64, m.raw.el[b] as i64);
    for i in 1..n {
        let lerp = |from: i16, to: i16| (from as i64 * K + 1) * (n - i) + to as i64 * K * i;
        let (x, z) = (lerp(m.cx[a], m.cx[b]), lerp(m.cz[a], m.cz[b]));
        let y = -x - z;
        let round = |v: i64| (2 * v + den).div_euclid(2 * den);
        let (mut rx, ry, mut rz) = (round(x), round(y), round(z));
        let (dx, dy, dz) = ((rx * den - x).abs(), (ry * den - y).abs(), (rz * den - z).abs());
        if dx > dy && dx > dz {
            rx = -ry - rz;
        } else if dy <= dz {
            rz = -rx - ry;
        }
        let Some(j) = m.at((rx + rz.div_euclid(2)) as i32, rz as i32) else { continue };
        if m.raw.el[j as usize] as i64 * n > (ea + 8) * n + (eb - ea) * i + 10 * n {
            return false;
        }
    }
    true
}

/// The hex at column `q`, row `r`, each clamped to the map.
pub fn ix(m: &Map, q: i32, r: i32) -> Hex {
    (r.clamp(0, m.raw.rows - 1) * m.raw.cols + q.clamp(0, m.raw.cols - 1)) as Hex
}

/// `ix` for a column given in half hexes; half a column rounds up.
pub fn ix2(m: &Map, q2: i32, r: i32) -> Hex {
    ix(m, (q2 + 1).div_euclid(2), r)
}
