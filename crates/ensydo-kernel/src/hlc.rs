//! Ensydo's hybrid logical clock (HLC): the TS core's `hlc.ts`, ported; fixtures: the TS tests
//! in `hlc.test.ts`, run against this port through the WASM shim (`ensydo-wasm`).
//!
//! A timestamp is `<wall ms><counter><device id>`, the first two in base 36 with a fixed width (9
//! and 3 digits), so plain string comparison orders timestamps: by wall time, then counter, then
//! device. The physical clock is an input (the shell's time in ms), never read here.
use std::cmp::Ordering;

const WALL_DIGITS: usize = 9;
const COUNTER_DIGITS: usize = 3;
const PREFIX: usize = WALL_DIGITS + COUNTER_DIGITS;
/// The largest counter: `36^3 - 1`.
const MAX_COUNTER: u64 = 36_u64.pow(3) - 1;
/// The largest wall time: `36^9 - 1`.
const MAX_WALL: u64 = 36_u64.pow(9) - 1;
/// Device IDs are 10 digits (`ids.ts`); longer ones are refused, so a timestamp stays small.
const MAX_DEVICE_DIGITS: usize = 32;
/// Remote timestamps further ahead of the local clock than this are ignored.
const MAX_DRIFT_MS: u64 = 24 * 60 * 60 * 1000;
/// Records stamped further ahead than this are invalid: a value stamped at the end of time would
/// win against every later edit, forever.
const MAX_AHEAD_MS: i128 = 366 * 24 * 60 * 60 * 1000;

/// What went wrong.
#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum HlcError {
    /// `parseHlc` on a string that isn't a timestamp; holds its first 64 UTF-16 code units.
    #[error("Invalid HLC timestamp: {0}")]
    Invalid(String),
    /// `new Hlc` with a device ID that isn't base 36.
    #[error("Device IDs are base 36 (0-9, a-z)")]
    Device,
}

/// The parts of a timestamp. `hlc.ts` `HlcParts`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HlcParts {
    /// Physical time in ms since the epoch.
    pub wall: u64,
    /// Orders timestamps with the same wall time.
    pub counter: u64,
    /// The device that issued it (base 36).
    pub device: String,
}

/// The wall time and counter one step on.
const fn after_one(wall: u64, counter: u64) -> (u64, u64) {
    if counter >= MAX_COUNTER {
        // Saturates at u64::MAX ms (no clock gets there) instead of panicking.
        (wall.saturating_add(1), 0)
    } else {
        (wall, counter + 1)
    }
}

impl HlcParts {
    /// The next timestamp: one more on the counter.
    pub const fn tick(&mut self) {
        (self.wall, self.counter) = after_one(self.wall, self.counter);
    }
}

const fn is_base36(c: char) -> bool {
    c.is_ascii_digit() || c.is_ascii_lowercase()
}

/// Whether `ts` matches `^[0-9a-z]{13,44}$`, `hlc.ts`'s `PATTERN`.
fn well_formed(ts: &str) -> bool {
    // All ASCII when it matches, so bytes are characters.
    (PREFIX + 1..=PREFIX + MAX_DEVICE_DIGITS).contains(&ts.len()) && ts.chars().all(is_base36)
}

fn base36(mut n: u64, width: usize) -> String {
    let mut digits = Vec::new();
    loop {
        let digit = u32::try_from(n % 36)
            .ok()
            .and_then(|d| char::from_digit(d, 36));
        digits.push(digit.unwrap_or('0'));
        n /= 36;
        if n == 0 {
            break;
        }
    }
    while digits.len() < width {
        digits.push('0');
    }
    digits.iter().rev().collect()
}

/// The value of base-36 digits, as `parseInt(s, 36)` (only called on well-formed parts).
fn from_base36(s: &str) -> u64 {
    s.chars()
        .filter_map(|c| c.to_digit(36))
        .fold(0, |n, d| n * 36 + u64::from(d))
}

/// `hlc.ts` `formatHlc`. Values past the fixed width get more digits, as `padStart` does.
#[must_use]
pub fn format_hlc(parts: &HlcParts) -> String {
    format!(
        "{}{}{}",
        base36(parts.wall, WALL_DIGITS),
        base36(parts.counter, COUNTER_DIGITS),
        parts.device
    )
}

/// `hlc.ts` `parseHlc`.
///
/// # Errors
/// [`HlcError::Invalid`] when `ts` isn't a timestamp.
pub fn parse_hlc(ts: &str) -> Result<HlcParts, HlcError> {
    if !well_formed(ts) {
        // `ts.slice(0, 64)`: UTF-16 code units, as TS counts.
        let units: Vec<u16> = ts.encode_utf16().take(64).collect();
        return Err(HlcError::Invalid(String::from_utf16_lossy(&units)));
    }
    let (wall, rest) = ts.split_at(WALL_DIGITS);
    let (counter, device) = rest.split_at(COUNTER_DIGITS);
    Ok(HlcParts {
        wall: from_base36(wall),
        counter: from_base36(counter),
        device: device.to_owned(),
    })
}

/// The first timestamp of `device` past `ts`, whatever the time is now.
///
/// # Errors
/// [`HlcError::Invalid`] when `ts` isn't a timestamp.
pub(crate) fn just_after(ts: &str, device: &str) -> Result<String, HlcError> {
    let mut p = parse_hlc(ts)?;
    if p.wall < MAX_WALL || p.counter < MAX_COUNTER {
        p.tick();
    }
    device.clone_into(&mut p.device);
    Ok(format_hlc(&p))
}

/// `hlc.ts` `isHlc`: well-formed and not too far ahead of `now` (ms).
#[must_use]
pub fn is_hlc(ts: &str, now: i64) -> bool {
    well_formed(ts)
        && ts
            .get(..WALL_DIGITS)
            .is_some_and(|wall| i128::from(from_base36(wall)) <= i128::from(now) + MAX_AHEAD_MS)
}

/// `hlc.ts` `compareHlc`: -1, 0 or 1, by plain string order.
#[must_use]
pub fn compare_hlc(a: &str, b: &str) -> i8 {
    // The TS compares UTF-16 code units; timestamps are ASCII, where that is byte order. Other
    // strings: compare as UTF-16 too.
    match a.encode_utf16().cmp(b.encode_utf16()) {
        Ordering::Less => -1,
        Ordering::Equal => 0,
        Ordering::Greater => 1,
    }
}

/// `hlc.ts` `Hlc`: issues timestamps greater than every one it issued or received. The physical
/// time is passed to each call (the TS reads its `clock`).
#[derive(Debug, Clone)]
pub struct Hlc {
    device: String,
    wall: u64,
    counter: u64,
}

impl Hlc {
    /// `new Hlc(device)`.
    ///
    /// # Errors
    /// [`HlcError::Device`] when `device` isn't base 36.
    pub fn new(device: &str) -> Result<Self, HlcError> {
        if device.is_empty() || !device.chars().all(is_base36) {
            return Err(HlcError::Device);
        }
        Ok(Self {
            device: device.to_owned(),
            wall: 0,
            counter: 0,
        })
    }

    /// The device ID.
    #[must_use]
    pub fn device(&self) -> &str {
        &self.device
    }

    fn format(&self, wall: u64, counter: u64) -> String {
        format_hlc(&HlcParts {
            wall,
            counter,
            device: self.device.clone(),
        })
    }

    /// `Hlc.now`: a new timestamp, given the physical time.
    pub fn now(&mut self, physical: u64) -> String {
        if physical > self.wall {
            self.wall = physical;
            self.counter = 0;
        } else {
            self.tick();
        }
        self.format(self.wall, self.counter)
    }

    /// `Hlc.after`: a timestamp for overwriting a value stamped `previous`, without moving the
    /// clock past it.
    ///
    /// # Errors
    /// [`HlcError::Invalid`] when `previous` isn't a timestamp and is ahead of now.
    pub fn after(&mut self, previous: &str, physical: u64) -> Result<String, HlcError> {
        let ts = self.now(physical);
        if compare_hlc(&ts, previous) > 0 {
            return Ok(ts);
        }
        let p = parse_hlc(previous)?;
        // At the format's end a 10th wall digit would sort before everything: stay at the end.
        Ok(if p.wall >= MAX_WALL && p.counter >= MAX_COUNTER {
            self.format(MAX_WALL, MAX_COUNTER)
        } else if p.counter >= MAX_COUNTER {
            self.format(p.wall + 1, 0)
        } else {
            self.format(p.wall, p.counter + 1)
        })
    }

    /// `Hlc.latest`: the newest timestamp issued or received so far; `None` for a fresh clock.
    #[must_use]
    pub fn latest(&self) -> Option<String> {
        (self.wall != 0).then(|| self.format(self.wall, self.counter))
    }

    /// Whether the clock is past `physical`: its next timestamps only count on.
    #[must_use]
    pub fn ahead(&self, physical: u64) -> bool {
        self.wall > physical
    }

    /// For a clock read back at a start: while it's past `physical` its timestamps only count on,
    /// so ones issued since it was saved would come again. It goes on in the next millisecond
    /// (never a 10th wall digit: at the format's end it stays).
    pub fn resume(&mut self, physical: u64) {
        if self.ahead(physical) && self.wall < MAX_WALL {
            self.wall += 1;
            self.counter = 0;
        }
    }

    /// `Hlc.receive`: advances the clock past a timestamp from another device, given the
    /// physical time.
    ///
    /// # Errors
    /// [`HlcError::Invalid`] when `remote` isn't a timestamp.
    pub fn receive(&mut self, remote: &str, physical: u64) -> Result<(), HlcError> {
        let r = parse_hlc(remote)?;
        if r.wall.saturating_sub(physical) > MAX_DRIFT_MS {
            return Ok(()); // a timestamp from a broken clock
        }
        if r.wall > self.wall {
            self.wall = r.wall;
            self.counter = r.counter;
        } else if r.wall == self.wall && r.counter > self.counter {
            self.counter = r.counter;
        }
        Ok(())
    }

    fn tick(&mut self) {
        (self.wall, self.counter) = after_one(self.wall, self.counter);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_and_parses() {
        let parts = HlcParts {
            wall: 1000,
            counter: 2,
            device: "aa".into(),
        };
        let ts = format_hlc(&parts);
        assert_eq!(ts, "0000000rs002aa");
        assert_eq!(parse_hlc(&ts).unwrap(), parts);
        assert!(matches!(parse_hlc("nope"), Err(HlcError::Invalid(s)) if s == "nope"));
    }

    #[test]
    fn is_monotonic_when_the_wall_clock_goes_back() {
        let mut hlc = Hlc::new("aa").unwrap();
        let a = hlc.now(1000);
        let b = hlc.now(1000);
        let c = hlc.now(500);
        assert_eq!(compare_hlc(&a, &b), -1);
        assert_eq!(compare_hlc(&b, &c), -1);
        assert_eq!(parse_hlc(&c).unwrap().counter, 2);
    }

    #[test]
    fn goes_past_what_was_issued_after_it_was_saved() {
        let mut hlc = Hlc::new("aa").unwrap();
        hlc.now(5000);
        let saved = hlc.latest().unwrap();
        let unsaved = hlc.now(1000);
        let read = |physical| {
            let mut hlc = Hlc::new("aa").unwrap();
            hlc.receive(&saved, physical).unwrap();
            hlc.resume(physical);
            hlc
        };
        assert!(read(1000).now(1000) > unsaved);
        // Its own time is past it: nothing to skip.
        assert_eq!(read(5000).latest(), Some(saved.clone()));
        // At the format's end it stays.
        let mut end = Hlc::new("aa").unwrap();
        end.now(MAX_WALL);
        end.resume(1000);
        assert_eq!(parse_hlc(&end.latest().unwrap()).unwrap().wall, MAX_WALL);
    }

    #[test]
    fn checks_how_far_ahead() {
        let ts = Hlc::new("aa").unwrap().now(1000);
        assert!(is_hlc(&ts, 0));
        assert!(!is_hlc(&ts, -(366 * 24 * 60 * 60 * 1000)));
        assert!(!is_hlc("0000000rs002A", 0));
    }

    #[test]
    fn receives_from_other_devices_but_not_from_broken_clocks() {
        let mut hlc = Hlc::new("aa").unwrap();
        assert_eq!(hlc.latest(), None);
        let remote = Hlc::new("bb").unwrap().now(5000);
        hlc.receive(&remote, 1000).unwrap();
        assert_eq!(hlc.latest().unwrap(), "0000003uw000aa");
        assert_eq!(parse_hlc(&hlc.now(1000)).unwrap().counter, 1);
        let far = Hlc::new("cc").unwrap().now(1000 + MAX_DRIFT_MS + 1);
        hlc.receive(&far, 1000).unwrap();
        assert_eq!(parse_hlc(&hlc.now(1000)).unwrap().wall, 5000);
        assert!(hlc.receive("nope", 1000).is_err());
    }

    /// Several edits within one millisecond differ only by the counter. Got wrong, the edit made
    /// next gets a time that was given out before, or one older than what just came in, and loses.
    #[test]
    fn many_edits_in_one_millisecond_stay_in_order() {
        let from = |wall, counter| {
            format_hlc(&HlcParts {
                wall,
                counter,
                device: "bb".into(),
            })
        };
        let mut hlc = Hlc::new("aa").unwrap();
        let mut next_after = |remote: &str| {
            let given = hlc.now(1000);
            hlc.receive(remote, 1000).unwrap();
            let next = hlc.now(1000);
            assert!(next > given, "{next} isn't after {given}, given out before");
            assert!(next.as_str() > remote, "{next} loses to {remote}");
            let next = parse_hlc(&next).unwrap();
            (next.wall, next.counter)
        };
        // Ahead of what was given out here, in the same millisecond.
        assert_eq!(next_after(&from(1000, 7)), (1000, 8));
        // Behind it: the clock doesn't go back.
        assert_eq!(next_after(&from(1000, 3)), (1000, 10));
        // From a device whose clock is ahead, its fifth edit there.
        assert_eq!(next_after(&from(5000, 4)), (5000, 5));
        // More edits than here, but earlier.
        assert_eq!(next_after(&from(3000, 90)), (5000, 7));
    }

    #[test]
    fn carries_the_counter_into_the_wall_time() {
        let mut hlc = Hlc::new("aa").unwrap();
        hlc.now(1000);
        for _ in 0..MAX_COUNTER {
            hlc.now(1000);
        }
        assert_eq!(
            parse_hlc(&hlc.now(1000)).unwrap(),
            HlcParts {
                wall: 1001,
                counter: 0,
                device: "aa".into()
            }
        );
        // after() past a counter at its end moves to the next ms.
        let previous = format_hlc(&HlcParts {
            wall: 9000,
            counter: MAX_COUNTER,
            device: "bb".into(),
        });
        let mut other = Hlc::new("aa").unwrap();
        assert_eq!(
            parse_hlc(&other.after(&previous, 1000).unwrap())
                .unwrap()
                .wall,
            9001
        );
        // At the end of u64 it saturates rather than panics.
        let mut end = Hlc::new("aa").unwrap();
        end.now(u64::MAX);
        for _ in 0..=MAX_COUNTER {
            end.now(u64::MAX);
        }
        // (Past 36^9 the wall takes more digits than the format has, as in TS.)
        assert!(end.latest().is_some_and(|ts| ts.len() > 14));
    }

    #[test]
    fn stays_at_the_end_of_the_format() {
        let mut hlc = Hlc::new("aa").unwrap();
        assert_eq!(hlc.after("zzzzzzzzzzzzbb", 1000).unwrap(), "zzzzzzzzzzzzaa");
        assert!(Hlc::new("A").is_err());
    }
}
