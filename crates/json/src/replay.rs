//! Plays a recorded battle. In minute `k` the battle has run for `k` minutes and then taken the inputs of that minute.
//! What a side sees is made anew as if without delay: contact numbers and the time of a score may differ from the battle.

use crate::names::*;
use rules_core::battle::Battle;
use rules_core::coef::DUR_MIN;
use rules_core::data::SHIPPED;
use rules_core::types::{SIDES, Side};
use rules_core::view::SideView;
use serde_json::{Value, json};

/// Minutes between two saved states.
const SAVE_EVERY: i32 = 60;

pub struct Replay {
    r: rules_replay::Replay,
    b: Battle,
    /// Inputs taken so far.
    fed: usize,
    /// The state of every `SAVE_EVERY` minutes walked so far, inputs included, and how many had been taken.
    saved: Vec<(Vec<u8>, usize)>,
}

impl Replay {
    /// Walks nowhere yet: the first call that asks for a minute plays the battle up to it.
    pub fn open(json: &str) -> Result<Replay, Fail> {
        let r = rules_replay::parse(SHIPPED, json).map_err(|e| code(&e))?;
        if !(0..=DUR_MIN).contains(&r.duration) {
            return Err("duration");
        }
        if r.inputs.iter().any(|x| !(0..=r.duration).contains(&x.at)) {
            return Err("inputs");
        }
        let b = Battle::new(SHIPPED, &r.setup).map_err(|_| "setup")?;
        let mut p = Replay { r, b, fed: 0, saved: Vec::new() };
        p.feed()?;
        p.saved.push((p.b.save(), p.fed));
        Ok(p)
    }

    pub fn duration(&self) -> i32 {
        self.r.duration
    }

    /// The state hash at the end, to be compared with the one in the record.
    pub fn hash(&mut self) -> Result<String, Fail> {
        self.seek(self.r.duration)?;
        Ok(self.b.hash())
    }

    /// `ReplayFrame` of the API, its units as `own_unit` makes them. `view` is a side or `all`.
    pub fn frame(&mut self, at: i32, view: &str) -> Result<String, Fail> {
        let side = if view == "all" { None } else { Some(find(&rules_replay::SIDES, view, "view")?) };
        self.seek(at.clamp(0, self.r.duration))?;
        let b = &self.b;
        let cols = b.map().raw.cols;
        let v = b.view(side.unwrap_or(Side::Attacker));
        let mut frame = json!({
            "at": v.minute,
            "ended": (v.minute >= self.r.duration).then_some(self.r.end_reason),
            "weather": weather(&v),
            "night": v.night,
            "objectives": objectives(&v),
            "view": view,
        });
        match side {
            None => {
                let [attacker, defender] = b.tally();
                frame["score"] = json!({ "attacker": tally_score(&attacker), "defender": tally_score(&defender) });
                frame["units"] = SIDES.into_iter().flat_map(|side| self.units(side, &b.view(side))).collect();
            }
            Some(side) => {
                let [mine, enemy] = v.score.each_ref().map(score);
                let (attacker, defender) = if side == Side::Attacker { (mine, enemy) } else { (enemy, mine) };
                frame["score"] = json!({ "attacker": attacker, "defender": defender });
                frame["units"] = self.units(side, &v).into();
                frame["visibleHexes"] = v.visible.as_slice().into();
                frame["contacts"] = v.contacts.iter().map(|c| contact(cols, c)).collect();
                frame["ghosts"] = v.ghosts.iter().map(|x| ghost(cols, x)).collect();
            }
        }
        Ok(frame.to_string())
    }

    fn units(&self, side: Side, v: &SideView) -> Vec<Value> {
        let cols = self.b.map().raw.cols;
        let unit = |u| {
            let mut unit = own_unit(cols, self.b.nation(side), u, own_order(cols, &u.order));
            unit["side"] = side_name(side).into();
            unit
        };
        v.units.iter().map(unit).collect()
    }

    /// From the nearest saved state. A battle that ends before its record does is refused in the minute after its end.
    fn seek(&mut self, at: i32) -> Result<(), Fail> {
        let near = (at / SAVE_EVERY).min(self.saved.len() as i32 - 1);
        if at < self.b.minute() || self.b.minute() < near * SAVE_EVERY {
            let (state, fed) = &self.saved[near as usize];
            self.b = Battle::restore(SHIPPED, self.r.setup.map, state).map_err(|_| "state")?;
            self.fed = *fed;
        }
        while self.b.minute() < at {
            if self.b.ended().is_some() {
                return Err("ended");
            }
            self.step()?;
            if self.b.minute() == self.saved.len() as i32 * SAVE_EVERY {
                self.saved.push((self.b.save(), self.fed));
            }
        }
        Ok(())
    }

    fn step(&mut self) -> Result<(), Fail> {
        self.b.step();
        // Nobody reads these here. They would pile up.
        self.b.take_events();
        self.b.take_ai_orders();
        for side in SIDES {
            self.b.take_side(side);
        }
        self.feed()
    }

    fn feed(&mut self) -> Result<(), Fail> {
        while let Some(x) = self.r.inputs.get(self.fed).filter(|x| x.at == self.b.minute()) {
            self.b.feed(&x.input).map_err(|_| "inputs")?;
            self.fed += 1;
        }
        Ok(())
    }
}
