//! hlc.ts: hybrid logical clock timestamps, 9 base-36 digits of wall ms ‖ 3 of counter ‖ device.
//! They compare as plain strings.

use crate::crypto::radix36;
use std::time::{SystemTime, UNIX_EPOCH};

const WALL_DIGITS: usize = 9;
const PREFIX: usize = 12;
const MAX_COUNTER: u64 = 36u64.pow(3) - 1;
const MAX_WALL: u64 = 36u64.pow(9) - 1;
const MAX_DRIFT_MS: u64 = 24 * 60 * 60 * 1000;

pub struct Hlc {
    pub device: String,
    wall: u64,
    counter: u64,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as u64
}

pub fn format(wall: u64, counter: u64, device: &str) -> String {
    format!("{:0>9}{:0>3}{}", radix36(wall), radix36(counter), device)
}

pub fn parse(ts: &str) -> Option<(u64, u64)> {
    if ts.len() <= PREFIX || !ts.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_lowercase()) {
        return None;
    }
    let wall = u64::from_str_radix(&ts[..WALL_DIGITS], 36).ok()?;
    let counter = u64::from_str_radix(&ts[WALL_DIGITS..PREFIX], 36).ok()?;
    Some((wall, counter))
}

impl Hlc {
    pub fn new(device: String) -> Self {
        Hlc { device, wall: 0, counter: 0 }
    }

    pub fn now(&mut self) -> String {
        let physical = now_ms();
        if physical > self.wall {
            self.wall = physical;
            self.counter = 0;
        } else if self.counter >= MAX_COUNTER {
            self.wall += 1;
            self.counter = 0;
        } else {
            self.counter += 1;
        }
        format(self.wall, self.counter, &self.device)
    }

    pub fn after(&mut self, previous: &str) -> String {
        let ts = self.now();
        if ts.as_str() > previous {
            return ts;
        }
        let Some((w, c)) = parse(previous) else { return ts };
        if w >= MAX_WALL && c >= MAX_COUNTER {
            return format(MAX_WALL, MAX_COUNTER, &self.device);
        }
        if c >= MAX_COUNTER {
            format(w + 1, 0, &self.device)
        } else {
            format(w, c + 1, &self.device)
        }
    }

    pub fn receive(&mut self, remote: &str) {
        let Some((w, c)) = parse(remote) else { return };
        if w > now_ms() + MAX_DRIFT_MS {
            return;
        }
        if w > self.wall {
            self.wall = w;
            self.counter = c;
        } else if w == self.wall && c > self.counter {
            self.counter = c;
        }
    }

    /// engine.ts editClock: one `now()` for the edit; each field's time is that, or later than
    /// the field's previous time.
    pub fn edit_clock(&mut self) -> impl FnMut(&str) -> String + '_ {
        let t = self.now();
        move |prev: &str| if prev < t.as_str() { t.clone() } else { self.after(prev) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn formats_and_orders() {
        assert_eq!(format(1, 2, "dev"), "000000001002dev");
        let mut h = Hlc::new("abcdefghij".into());
        let a = h.now();
        let b = h.now();
        assert!(b > a);
        assert!(h.after("zzzzzzzzz000x") > "zzzzzzzzz000x".to_string());
        assert_eq!(parse(&a).unwrap().0.to_string().len(), 13);
    }
}
