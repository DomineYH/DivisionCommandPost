//! Throwaway spike (issue #7): do integer / fixed-point game-rule calculations with a
//! seeded RNG give bit-identical results in a native build and a wasm32 build?
//! The three calculations mimic the demo rules (PRD ch. 4) — values are placeholders.

pub const W: i32 = 44;
pub const H: i32 = 30;
/// i64 fields per seed record; the record is RECORD_I64 little-endian i64s.
pub const RECORD_I64: usize = 10;
pub const RECORD_BYTES: usize = RECORD_I64 * 8;

/// Q16.16 fixed point stored in i64.
const ONE: i64 = 1 << 16;
const fn fx(num: i64, den: i64) -> i64 {
    num * ONE / den
}
fn mul(a: i64, b: i64) -> i64 {
    (a * b) >> 16
}
fn div(a: i64, b: i64) -> i64 {
    (a << 16) / b
}
/// sqrt of a Q16.16 value, result Q16.16 (integer Newton on x<<16).
fn sqrt_fx(x: i64) -> i64 {
    let n = (x as u64) << 16;
    if n == 0 {
        return 0;
    }
    let mut r = n;
    let mut y = (r + 1) / 2;
    while y < r {
        r = y;
        y = (r + n / r) / 2;
    }
    r as i64
}

/// SplitMix64: wrapping integer ops only, identical on every target.
pub struct Rng(u64);
impl Rng {
    pub fn new(seed: u64) -> Self {
        Rng(seed)
    }
    fn next(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }
    fn range(&mut self, lo: i64, hi_incl: i64) -> i64 {
        lo + (self.next() % (hi_incl - lo + 1) as u64) as i64
    }
}

#[derive(Clone, Copy)]
enum Terrain {
    Road,
    Field,
    Forest,
    Swamp,
}

struct Map {
    elev: Vec<i64>, // metres
    terr: Vec<Terrain>,
}

/// Axial (q, r) <-> odd-r offset storage.
fn idx(q: i32, r: i32) -> Option<usize> {
    let col = q + (r - (r & 1)) / 2;
    (r >= 0 && r < H && col >= 0 && col < W).then(|| (r * W + col) as usize)
}
const DIRS: [(i32, i32); 6] = [(1, 0), (1, -1), (0, -1), (-1, 0), (-1, 1), (0, 1)];
fn hex_dist(a: (i32, i32), b: (i32, i32)) -> i32 {
    let (dq, dr) = (a.0 - b.0, a.1 - b.1);
    (dq.abs() + dr.abs() + (dq + dr).abs()) / 2
}
fn random_hex(rng: &mut Rng) -> (i32, i32) {
    let r = rng.range(0, (H - 1) as i64) as i32;
    let col = rng.range(0, (W - 1) as i64) as i32;
    (col - (r - (r & 1)) / 2, r)
}

impl Map {
    fn generate(rng: &mut Rng) -> Map {
        let n = (W * H) as usize;
        let mut elev: Vec<i64> = (0..n).map(|_| rng.range(0, 400)).collect();
        // Two smoothing passes (integer average over the hex and its neighbours).
        for _ in 0..2 {
            let prev = elev.clone();
            for r in 0..H {
                for col in 0..W {
                    let q = col - (r - (r & 1)) / 2;
                    let (mut sum, mut cnt) = (prev[idx(q, r).unwrap()], 1);
                    for (dq, dr) in DIRS {
                        if let Some(i) = idx(q + dq, r + dr) {
                            sum += prev[i];
                            cnt += 1;
                        }
                    }
                    elev[idx(q, r).unwrap()] = sum / cnt;
                }
            }
        }
        let terr = (0..n)
            .map(|_| match rng.range(0, 9) {
                0 => Terrain::Road,
                1..=5 => Terrain::Field,
                6..=8 => Terrain::Forest,
                _ => Terrain::Swamp,
            })
            .collect();
        Map { elev, terr }
    }
}

/// 1) Foot march time over a 20-hex random walk: base speed by terrain (road 4 km/h,
/// field 2.4 km/h ...), uphill/downhill slope factor, weather factor.
/// Returns (total minutes Q16.16, checksum of per-step minutes).
fn march(map: &Map, rng: &mut Rng) -> (i64, i64) {
    let weather = [ONE, fx(85, 100), fx(70, 100)][rng.range(0, 2) as usize];
    let mut pos = random_hex(rng);
    let (mut total, mut check) = (0i64, 0i64);
    let mut steps = 0;
    while steps < 20 {
        let (dq, dr) = DIRS[rng.range(0, 5) as usize];
        let next = (pos.0 + dq, pos.1 + dr);
        let Some(j) = idx(next.0, next.1) else { continue };
        let i = idx(pos.0, pos.1).unwrap();
        let base = match map.terr[j] {
            Terrain::Road => fx(40, 10),
            Terrain::Field => fx(24, 10),
            Terrain::Forest => fx(16, 10),
            Terrain::Swamp => fx(10, 10),
        };
        let slope = div(map.elev[j] - map.elev[i], 500 * ONE); // rise / 500 m
        let slope_f = if slope > 0 {
            (ONE - 6 * slope).max(fx(25, 100))
        } else {
            (ONE + 2 * slope).max(fx(50, 100))
        };
        let speed = mul(mul(base, slope_f), weather); // km/h, Q16.16
        let minutes = div(fx(30, 1), speed); // 0.5 km * 60 min / speed
        total += minutes;
        check = check.wrapping_mul(31).wrapping_add(minutes);
        pos = next;
        steps += 1;
    }
    (total, check)
}

/// Round fractional cube coords (Q16.16) to a hex, integer-only.
fn cube_round(x: i64, y: i64, z: i64) -> (i32, i32) {
    let rnd = |v: i64| (v + ONE / 2).div_euclid(ONE);
    let (mut rx, ry, mut rz) = (rnd(x), rnd(y), rnd(z));
    let (dx, dy, dz) = ((rx * ONE - x).abs(), (ry * ONE - y).abs(), (rz * ONE - z).abs());
    if dx > dy && dx > dz {
        rx = -ry - rz;
    } else if dy <= dz {
        rz = -rx - ry;
    }
    (rx as i32, rz as i32)
}

/// 2) Hex line of sight: eye 10 m above ground, forest adds 15 m obstacle.
/// Returns (visible?, minimum clearance along the line in metres Q16.16).
fn line_of_sight(map: &Map, a: (i32, i32), b: (i32, i32)) -> (bool, i64) {
    let n = hex_dist(a, b) as i64;
    let h0 = (map.elev[idx(a.0, a.1).unwrap()] + 10) * ONE;
    let h1 = (map.elev[idx(b.0, b.1).unwrap()] + 10) * ONE;
    // cube coords with a small nudge so ties break the same way every time
    let (ax, az) = (a.0 as i64 * ONE + 7, a.1 as i64 * ONE + 13);
    let (bx, bz) = (b.0 as i64 * ONE + 7, b.1 as i64 * ONE + 13);
    let mut min_clear = i64::MAX;
    for k in 1..n {
        let x = ax + (bx - ax) * k / n;
        let z = az + (bz - az) * k / n;
        let (q, r) = cube_round(x, -x - z, z);
        let Some(i) = idx(q, r) else { continue }; // line clipped a map corner
        let ground = (map.elev[i] + if matches!(map.terr[i], Terrain::Forest) { 15 } else { 0 }) * ONE;
        let sight = h0 + (h1 - h0) * k / n;
        min_clear = min_clear.min(sight - ground);
    }
    (min_clear > 0, if n <= 1 { 0 } else { min_clear })
}

/// 3) One engagement: strength x firepower vs strength x protection x entrenchment x
/// terrain, square-root of the force ratio, a 2d6 roll, morale loss and retreat.
fn engagement(rng: &mut Rng) -> [i64; 5] {
    let men_a = rng.range(300, 3000);
    let men_d = rng.range(200, 2500);
    let fire = fx(rng.range(80, 160), 100);
    let prot = fx(rng.range(80, 140), 100);
    let entrench = rng.range(0, 3);
    let terrain = [ONE, fx(125, 100), fx(150, 100)][rng.range(0, 2) as usize];
    let (mut mor_a, mut mor_d) = (fx(rng.range(50, 100), 1), fx(rng.range(50, 100), 1));
    let pow_a = men_a * fire;
    let pow_d = mul(mul(men_d * prot, ONE + entrench * fx(25, 100)), terrain);
    let ratio = div(pow_a, pow_d);
    let roll = rng.range(1, 6) + rng.range(1, 6);
    let luck = fx(roll + 5, 12);
    // 3% base loss per engagement, scaled by sqrt(force ratio) and luck
    let loss_d = mul(mul(men_d * fx(3, 100), sqrt_fx(ratio)), luck) >> 16;
    let loss_a = mul(mul(men_a * fx(3, 100), sqrt_fx(div(ONE, ratio))), fx(17 - roll, 12)) >> 16;
    mor_d -= div(loss_d * 100 * ONE, men_d * ONE) * 2;
    mor_a -= div(loss_a * 100 * ONE, men_a * ONE) * 2;
    let retreat = (mor_d < fx(40, 1)) as i64;
    [loss_a, loss_d, mor_a, mor_d, retreat]
}

/// Everything one seed produces, as RECORD_I64 values.
pub fn run_seed(seed: u64) -> [i64; RECORD_I64] {
    let mut rng = Rng::new(seed);
    let map = Map::generate(&mut rng);
    let (minutes, step_check) = march(&map, &mut rng);
    let (mut mask, mut clear_sum) = (0i64, 0i64);
    let mut k = 0;
    while k < 8 {
        let (a, b) = (random_hex(&mut rng), random_hex(&mut rng));
        if hex_dist(a, b) > 12 {
            continue;
        }
        let (vis, clear) = line_of_sight(&map, a, b);
        mask |= (vis as i64) << k;
        clear_sum = clear_sum.wrapping_add(clear);
        k += 1;
    }
    let [la, ld, ma, md, rt] = engagement(&mut rng);
    [seed as i64, minutes, step_check, mask, clear_sum, la, ld, ma, md, rt]
}

/// Records for seeds 0..n, concatenated as little-endian bytes.
pub fn run_all(n: u32) -> Vec<u8> {
    (0..n as u64).flat_map(|s| run_seed(s)).flat_map(i64::to_le_bytes).collect()
}

/// Optional float probe (not part of the determinism hash): FNV-1a over the bit
/// patterns of exp / sin / powf / sqrt for n deterministic inputs. `which`: bit 0 exp,
/// bit 1 sin, bit 2 powf, bit 3 sqrt (15 = all).
pub fn float_probe(n: u32, which: u32) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    let mut eat = |v: f64| {
        for b in v.to_bits().to_le_bytes() {
            h = (h ^ b as u64).wrapping_mul(0x100_0000_01b3);
        }
    };
    for i in 0..n {
        let x = (i as f64) * 0.001_234_567 - 7.0;
        if which & 1 != 0 { eat(x.exp()) }
        if which & 2 != 0 { eat(x.sin()) }
        if which & 4 != 0 { eat(x.abs().powf(1.7)) }
        if which & 8 != 0 { eat(x.abs().sqrt()) }
    }
    h
}

// ---- wasm32 raw ABI (no wasm-bindgen): JS calls run(n) and reads n*RECORD_BYTES bytes at the pointer.
#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn run(n: u32) -> *const u8 {
    Box::leak(run_all(n).into_boxed_slice()).as_ptr()
}
#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn record_bytes() -> u32 {
    RECORD_BYTES as u32
}
#[cfg(target_arch = "wasm32")]
#[unsafe(no_mangle)]
pub extern "C" fn probe(n: u32, which: u32) -> u64 {
    float_probe(n, which)
}
