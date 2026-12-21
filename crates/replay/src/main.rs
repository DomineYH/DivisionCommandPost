//! `rules-replay hash <file>` plays a replay and prints its end hash; exit code 1 if the file records another one.
//! `rules-replay bytes <file>` writes its canonical bytes, which the WASM build plays (`scripts/engines.sh`).

use rules_core::data::SHIPPED;
use rules_core::replay::{replay_bytes, replay_end_hash};
use std::io::Write;
use std::process::ExitCode;

fn main() -> ExitCode {
    run().unwrap_or_else(|e| {
        eprintln!("rules-replay: {e}");
        ExitCode::from(2)
    })
}

fn run() -> Result<ExitCode, String> {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [command, file] = args.as_slice() else { return Err("usage: rules-replay hash|bytes <file>".into()) };
    let json = std::fs::read_to_string(file).map_err(|e| format!("{file}: {e}"))?;
    let r = rules_replay::parse(SHIPPED, &json).map_err(|e| format!("{file}: {e:?}"))?;
    match command.as_str() {
        "hash" => {
            let hash = replay_end_hash(SHIPPED, &r.setup, &r.inputs, r.duration).map_err(|e| format!("{file}: {e:?}"))?;
            println!("{hash}");
            if hash != r.end_hash {
                eprintln!("rules-replay: {file} records the end hash {}", r.end_hash);
                return Ok(ExitCode::FAILURE);
            }
        }
        "bytes" => {
            let bytes = replay_bytes(&r.setup, &r.inputs, r.duration);
            std::io::stdout().write_all(&bytes).map_err(|e| e.to_string())?;
        }
        other => return Err(format!("no such command: {other}")),
    }
    Ok(ExitCode::SUCCESS)
}
