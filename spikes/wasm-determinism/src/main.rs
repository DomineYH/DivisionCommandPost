//! Native side: `native records [n]` writes the raw record bytes to stdout (pipe into
//! sha256sum); `native probe [n]` prints the float-probe hash; `native show [n]` prints records.
use std::io::Write;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let n: u32 = args.get(2).map_or(100, |s| s.parse().expect("n"));
    match args.get(1).map(String::as_str) {
        Some("records") => std::io::stdout().write_all(&detcore_spike::run_all(n)).unwrap(),
        Some("probe") => [15, 1, 2, 4, 8].iter().for_each(|&w| println!("probe[{w}] {:016x}", detcore_spike::float_probe(n, w))),
        Some("show") => (0..n as u64).for_each(|s| println!("{:?}", detcore_spike::run_seed(s))),
        _ => eprintln!("usage: native records|probe|show [n]"),
    }
}
