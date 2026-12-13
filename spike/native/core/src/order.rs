//! order.ts: fractional-indexing 4.0 keys (base 62 digits, base 52 integer heads), plus Ensydo's
//! rule for equal neighbours (`before + "1"`).

const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const INT_DIGITS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

fn idx(set: &[u8], c: u8) -> Option<usize> {
    set.iter().position(|&d| d == c)
}

fn midpoint(a: &str, b: Option<&str>) -> Result<String, String> {
    let zero = DIGITS[0] as char;
    if let Some(b) = b {
        if a >= b {
            return Err(format!("{a} >= {b}"));
        }
    }
    if a.ends_with(zero) || b.is_some_and(|b| b.ends_with(zero)) {
        return Err("trailing zero".into());
    }
    if let Some(b) = b {
        let (ab, bb) = (a.as_bytes(), b.as_bytes());
        let mut n = 0;
        while n < bb.len() && *ab.get(n).unwrap_or(&DIGITS[0]) == bb[n] {
            n += 1;
        }
        if n > 0 {
            return Ok(format!("{}{}", &b[..n], midpoint(a.get(n..).unwrap_or(""), Some(&b[n..]))?));
        }
    }
    let da = if a.is_empty() { 0 } else { idx(DIGITS, a.as_bytes()[0]).ok_or("bad digit")? };
    let db = match b {
        Some(b) => idx(DIGITS, b.as_bytes()[0]).ok_or("bad digit")?,
        None => DIGITS.len(),
    };
    if db - da > 1 {
        let mid = ((da + db) as f64 * 0.5).round() as usize;
        Ok((DIGITS[mid] as char).to_string())
    } else if let Some(b) = b.filter(|b| b.len() > 1) {
        Ok(b[..1].to_string())
    } else {
        Ok(format!("{}{}", DIGITS[da] as char, midpoint(a.get(1..).unwrap_or(""), None)?))
    }
}

fn int_len(head: u8) -> Result<usize, String> {
    let i = idx(INT_DIGITS, head).ok_or_else(|| format!("invalid order key head: {}", head as char))?;
    let half = INT_DIGITS.len() / 2;
    Ok(if i < half { half - i + 1 } else { i - half + 2 })
}

fn int_part(key: &str) -> Result<&str, String> {
    let n = int_len(*key.as_bytes().first().ok_or("empty key")?)?;
    key.get(..n).ok_or_else(|| format!("invalid order key: {key}"))
}

fn validate(key: &str) -> Result<(), String> {
    let smallest = format!("{}{}", INT_DIGITS[0] as char, "0".repeat(INT_DIGITS.len() / 2));
    if key == smallest {
        return Err(format!("invalid order key: {key}"));
    }
    let i = int_part(key)?;
    if key[i.len()..].ends_with('0') {
        return Err(format!("invalid order key: {key}"));
    }
    Ok(())
}

fn step_integer(x: &str, up: bool) -> Result<Option<String>, String> {
    if x.len() != int_len(x.as_bytes()[0])? {
        return Err(format!("invalid integer part of order key: {x}"));
    }
    let b = x.as_bytes();
    let (wrap_from, wrap_to) = if up { (DIGITS.len() - 1, DIGITS[0]) } else { (0, DIGITS[DIGITS.len() - 1]) };
    let mut trailing = String::new();
    for i in (1..b.len()).rev() {
        let d = idx(DIGITS, b[i]).ok_or("bad digit")?;
        if d == wrap_from {
            trailing.insert(0, wrap_to as char);
        } else {
            let nd = if up { d + 1 } else { d - 1 };
            return Ok(Some(format!("{}{}{}{}", b[0] as char, &x[1..i], DIGITS[nd] as char, trailing)));
        }
    }
    let hi = idx(INT_DIGITS, b[0]).unwrap();
    if (up && hi == INT_DIGITS.len() - 1) || (!up && hi == 0) {
        return Ok(None);
    }
    let h = INT_DIGITS[if up { hi + 1 } else { hi - 1 }];
    let delta = int_len(h)? as i64 - int_len(b[0])? as i64;
    let rest = if delta > 0 {
        format!("{trailing}{}", wrap_to as char)
    } else if delta < 0 {
        trailing.get(1..).unwrap_or("").to_string()
    } else {
        trailing
    };
    Ok(Some(format!("{}{}", h as char, rest)))
}

pub fn key_between(a: Option<&str>, b: Option<&str>) -> Result<String, String> {
    if let Some(a) = a {
        validate(a)?;
    }
    if let Some(b) = b {
        validate(b)?;
    }
    let (a, b) = match (a, b) {
        (Some(x), Some(y)) if x > y => (Some(y), Some(x)),
        p => p,
    };
    match (a, b) {
        (None, None) => Ok(format!("{}{}", INT_DIGITS[INT_DIGITS.len() / 2] as char, DIGITS[0] as char)),
        (None, Some(b)) => {
            let ib = int_part(b)?;
            let fb = &b[ib.len()..];
            let smallest = format!("{}{}", INT_DIGITS[0] as char, "0".repeat(INT_DIGITS.len() / 2));
            if ib == smallest {
                return Ok(format!("{ib}{}", midpoint("", Some(fb))?));
            }
            if ib < b {
                return Ok(ib.to_string());
            }
            step_integer(ib, false)?.ok_or_else(|| "cannot decrement any more".into())
        }
        (Some(a), None) => {
            let ia = int_part(a)?;
            let fa = &a[ia.len()..];
            Ok(match step_integer(ia, true)? {
                Some(i) => i,
                None => format!("{ia}{}", midpoint(fa, None)?),
            })
        }
        (Some(a), Some(b)) => {
            let (ia, ib) = (int_part(a)?, int_part(b)?);
            let (fa, fb) = (&a[ia.len()..], &b[ib.len()..]);
            if ia == ib {
                return Ok(format!("{ia}{}", midpoint(fa, Some(fb))?));
            }
            let i = step_integer(ia, true)?.ok_or("cannot increment any more")?;
            if i.as_str() < b {
                Ok(i)
            } else {
                Ok(format!("{ia}{}", midpoint(fa, None)?))
            }
        }
    }
}

/// order.ts orderBetween: a key between two neighbours (None = start or end of the list).
pub fn order_between(before: Option<&str>, after: Option<&str>) -> String {
    let upper = match (before, after) {
        (Some(b), Some(a)) if a == b => Some(format!("{b}1")),
        _ => after.map(str::to_string),
    };
    key_between(before, upper.as_deref()).unwrap_or_else(|_| format!("{}1", before.unwrap_or("a0")))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matches_ts_vectors() {
        let v: serde_json::Value = serde_json::from_str(include_str!("../tests/vectors.fixture.json")).unwrap();
        for o in v["orders"].as_array().unwrap() {
            let (a, b, want) = (o[0].as_str(), o[1].as_str(), o[2].as_str().unwrap());
            assert_eq!(order_between(a, b), want, "between {a:?} and {b:?}");
        }
    }
}
