//! Port of `packages/core/src/order.ts`: fractional order keys, on a port of the
//! `fractional-indexing` package's `generateKeyBetween` (4.0.0, base 62). Keys are compared and
//! cut as JS does, by UTF-16 code unit. Tests: `order.test.ts` on the shim, and below.

use thiserror::Error;

/// What `generateKeyBetween` throws (its messages).
#[derive(Debug, Clone, PartialEq, Eq, Error)]
#[error("{0}")]
pub struct OrderError(pub String);

type Result<T> = core::result::Result<T, OrderError>;

/// `BASE_62_DIGITS`
const DIGITS: &[u8; 62] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ZERO: u16 = b'0' as u16;

type Key = Vec<u16>;

fn utf16(s: &str) -> Key {
    s.encode_utf16().collect()
}

fn text(k: &[u16]) -> String {
    String::from_utf16_lossy(k)
}

fn err(message: String) -> OrderError {
    OrderError(message)
}

/// `getDigitIndex(digits)[c]`: a byte table, so a character outside the digits reads 0. Past
/// a byte JS reads `undefined`: an error here.
fn index_of(c: u16) -> Result<i64> {
    if c > 255 {
        return Err(err(format!("invalid order key digit: {}", text(&[c]))));
    }
    Ok(DIGITS
        .iter()
        .position(|d| u16::from(*d) == c)
        .and_then(|i| i64::try_from(i).ok())
        .unwrap_or(0))
}

/// `digits[i]`, an error where JS would read `undefined` (a key that isn't one).
fn digit(i: i64) -> Result<u16> {
    usize::try_from(i)
        .ok()
        .and_then(|i| DIGITS.get(i))
        .map(|d| u16::from(*d))
        .ok_or_else(|| err(format!("invalid order key digit: {i}")))
}

fn last(k: &[u16]) -> Option<u16> {
    k.last().copied()
}

/// `midpoint(a, b, digits)`
fn midpoint(a: &[u16], b: Option<&[u16]>, depth: usize) -> Result<Key> {
    if depth > 10_000 {
        return Err(err("order key too long".into()));
    }
    if let Some(b) = b
        && a >= b
    {
        return Err(err(format!("{} >= {}", text(a), text(b))));
    }
    if last(a) == Some(ZERO) || b.is_some_and(|b| last(b) == Some(ZERO)) {
        return Err(err("trailing zero".into()));
    }
    if let Some(b) = b.filter(|b| !b.is_empty()) {
        let mut n = 0;
        while Some(a.get(n).copied().unwrap_or(ZERO)) == b.get(n).copied() {
            n += 1;
        }
        if n > 0 {
            let mut out: Key = b.get(..n).unwrap_or_default().to_vec();
            out.extend(midpoint(
                a.get(n..).unwrap_or_default(),
                Some(b.get(n..).unwrap_or_default()),
                depth + 1,
            )?);
            return Ok(out);
        }
    }
    let digit_a = a.first().map_or(Ok(0), |c| index_of(*c))?;
    // An empty `b` reads `undefined` in JS: no digit is more than one past `digit_a` then.
    let digit_b = match b {
        None => 62,
        Some(b) => b.first().map_or(Ok(-1), |c| index_of(*c))?,
    };
    if digit_b - digit_a > 1 {
        // Math.round(0.5 * (a + b)): halves round up.
        let sum = digit_a + digit_b;
        let mid = sum.div_euclid(2) + i64::from(sum.rem_euclid(2) == 1);
        return Ok(vec![digit(mid)?]);
    }
    if let Some(b) = b.filter(|b| b.len() > 1) {
        return Ok(b.get(..1).unwrap_or_default().to_vec());
    }
    let mut out = vec![digit(digit_a)?];
    out.extend(midpoint(a.get(1..).unwrap_or_default(), None, depth + 1)?);
    Ok(out)
}

/// `getIntegerLength(head)`
fn integer_length(head: Option<u16>) -> Result<usize> {
    let h = head.unwrap_or(0);
    if (u16::from(b'a')..=u16::from(b'z')).contains(&h) {
        Ok(usize::from(h - u16::from(b'a')) + 2)
    } else if (u16::from(b'A')..=u16::from(b'Z')).contains(&h) {
        Ok(usize::from(u16::from(b'Z') - h) + 2)
    } else {
        let head = head.map_or_else(|| "undefined".to_owned(), |h| text(&[h]));
        Err(err(format!("invalid order key head: {head}")))
    }
}

/// `getIntegerPart(key)`
fn integer_part(key: &[u16]) -> Result<&[u16]> {
    let n = integer_length(key.first().copied())?;
    key.get(..n)
        .ok_or_else(|| err(format!("invalid order key: {}", text(key))))
}

/// `"A" + digits[0].repeat(26)`: the smallest integer part.
fn smallest() -> Key {
    let mut k = vec![u16::from(b'A')];
    k.extend([ZERO; 26]);
    k
}

/// `validateOrderKey(key)`
fn validate(key: &[u16]) -> Result<()> {
    if key == smallest().as_slice() {
        return Err(err(format!("invalid order key: {}", text(key))));
    }
    let i = integer_part(key)?;
    if last(key.get(i.len()..).unwrap_or_default()) == Some(ZERO) {
        return Err(err(format!("invalid order key: {}", text(key))));
    }
    Ok(())
}

/// `validateInteger(int)`
fn validate_integer(int: &[u16]) -> Result<()> {
    if int.len() == integer_length(int.first().copied())? {
        Ok(())
    } else {
        Err(err(format!(
            "invalid integer part of order key: {}",
            text(int)
        )))
    }
}

/// `incrementInteger(x)`: `None` past the largest.
fn increment_integer(x: &[u16]) -> Result<Option<Key>> {
    validate_integer(x)?;
    let (head, rest) = x
        .split_first()
        .ok_or_else(|| err("invalid order key: ".into()))?;
    let mut digs = rest.to_vec();
    let mut carry = true;
    for d in digs.iter_mut().rev() {
        let next = index_of(*d)? + 1;
        if next == 62 {
            *d = ZERO;
        } else {
            *d = digit(next)?;
            carry = false;
            break;
        }
    }
    if !carry {
        let mut out = vec![*head];
        out.extend(digs);
        return Ok(Some(out));
    }
    if *head == u16::from(b'Z') {
        return Ok(Some(vec![u16::from(b'a'), ZERO]));
    }
    if *head == u16::from(b'z') {
        return Ok(None);
    }
    let h = head + 1;
    if h > u16::from(b'a') {
        digs.push(ZERO);
    } else {
        digs.pop();
    }
    let mut out = vec![h];
    out.extend(digs);
    Ok(Some(out))
}

/// `decrementInteger(x)`: `None` before the smallest.
fn decrement_integer(x: &[u16]) -> Result<Option<Key>> {
    validate_integer(x)?;
    let (head, rest) = x
        .split_first()
        .ok_or_else(|| err("invalid order key: ".into()))?;
    let top = u16::from(b'z');
    let mut digs = rest.to_vec();
    let mut borrow = true;
    for d in digs.iter_mut().rev() {
        let prev = index_of(*d)? - 1;
        if prev == -1 {
            *d = top;
        } else {
            *d = digit(prev)?;
            borrow = false;
            break;
        }
    }
    if !borrow {
        let mut out = vec![*head];
        out.extend(digs);
        return Ok(Some(out));
    }
    if *head == u16::from(b'a') {
        return Ok(Some(vec![u16::from(b'Z'), top]));
    }
    if *head == u16::from(b'A') {
        return Ok(None);
    }
    let h = head - 1;
    if h < u16::from(b'Z') {
        digs.push(top);
    } else {
        digs.pop();
    }
    let mut out = vec![h];
    out.extend(digs);
    Ok(Some(out))
}

/// `generateKeyBetween(a, b)`: a key between two keys (`None`: the start or end).
///
/// # Errors
/// What the package throws: an invalid key, `a >= b`, no room left.
pub fn generate_key_between(a: Option<&str>, b: Option<&str>) -> Result<String> {
    let (a, b) = (a.map(utf16), b.map(utf16));
    if let Some(a) = &a {
        validate(a)?;
    }
    if let Some(b) = &b {
        validate(b)?;
    }
    // Neighbours out of order are swapped (equal ones fail in `midpoint`).
    let (a, b) = match (a, b) {
        (Some(a), Some(b)) if a > b => (Some(b), Some(a)),
        other => other,
    };
    let out = match (&a, &b) {
        (None, None) => vec![u16::from(b'a'), ZERO],
        (None, Some(b)) => {
            let ib = integer_part(b)?;
            let fb = b.get(ib.len()..).unwrap_or_default();
            if ib == smallest().as_slice() {
                let mut out = ib.to_vec();
                out.extend(midpoint(&[], Some(fb), 0)?);
                out
            } else if ib < b.as_slice() {
                ib.to_vec()
            } else {
                decrement_integer(ib)?.ok_or_else(|| err("cannot decrement any more".into()))?
            }
        }
        (Some(a), None) => {
            let ia = integer_part(a)?;
            let fa = a.get(ia.len()..).unwrap_or_default();
            match increment_integer(ia)? {
                Some(i) => i,
                None => {
                    let mut out = ia.to_vec();
                    out.extend(midpoint(fa, None, 0)?);
                    out
                }
            }
        }
        (Some(a), Some(b)) => {
            let ia = integer_part(a)?;
            let fa = a.get(ia.len()..).unwrap_or_default();
            let ib = integer_part(b)?;
            let fb = b.get(ib.len()..).unwrap_or_default();
            if ia == ib {
                let mut out = ia.to_vec();
                out.extend(midpoint(fa, Some(fb), 0)?);
                out
            } else {
                let i = increment_integer(ia)?
                    .ok_or_else(|| err("cannot increment any more".into()))?;
                if i.as_slice() < b.as_slice() {
                    i
                } else {
                    let mut out = ia.to_vec();
                    out.extend(midpoint(fa, None, 0)?);
                    out
                }
            }
        }
    };
    Ok(text(&out))
}

/// `order.ts` `upper`: neighbours with the same key have no key between them: the new one goes
/// right after both (`before + '1'`).
fn upper(before: Option<&str>, after: Option<&str>) -> Option<String> {
    match (before, after) {
        (Some(b), Some(a)) if b == a => Some(format!("{b}1")),
        _ => after.map(str::to_owned),
    }
}

/// `order.ts` `orderBetween`: a key between two neighbours (`None`: the start or end of the
/// list).
///
/// # Errors
/// As [`generate_key_between`].
pub fn order_between(before: Option<&str>, after: Option<&str>) -> Result<String> {
    generate_key_between(before, upper(before, after).as_deref())
}

/// `generateNKeysBetween(a, b, n)`: `n` keys in order between `a` and `b`.
fn keys_between(a: Option<&str>, b: Option<&str>, n: usize) -> Result<Vec<String>> {
    match n {
        0 => return Ok(Vec::new()),
        1 => return Ok(vec![generate_key_between(a, b)?]),
        _ => {}
    }
    match (a, b) {
        (_, None) => {
            let mut c = generate_key_between(a, b)?;
            let mut out = vec![c.clone()];
            for _ in 1..n {
                c = generate_key_between(Some(&c), b)?;
                out.push(c.clone());
            }
            Ok(out)
        }
        (None, Some(_)) => {
            let mut c = generate_key_between(a, b)?;
            let mut out = vec![c.clone()];
            for _ in 1..n {
                c = generate_key_between(a, Some(&c))?;
                out.push(c.clone());
            }
            out.reverse();
            Ok(out)
        }
        (Some(_), Some(_)) => {
            let mid = n / 2;
            let c = generate_key_between(a, b)?;
            let mut out = keys_between(a, Some(&c), mid)?;
            out.push(c.clone());
            out.extend(keys_between(Some(&c), b, n - mid - 1)?);
            Ok(out)
        }
    }
}

/// `order.ts` `ordersBetween`: `n` keys in order between two neighbours.
///
/// # Errors
/// As [`generate_key_between`].
pub fn orders_between(before: Option<&str>, after: Option<&str>, n: usize) -> Result<Vec<String>> {
    keys_between(before, upper(before, after).as_deref(), n)
}

#[cfg(test)]
mod tests {
    use super::{generate_key_between as between, order_between};

    #[test]
    fn as_the_package() {
        // fractional-indexing's own examples.
        assert_eq!(between(None, None).unwrap(), "a0");
        assert_eq!(between(Some("a0"), None).unwrap(), "a1");
        assert_eq!(between(Some("a1"), None).unwrap(), "a2");
        assert_eq!(between(Some("a0"), Some("a1")).unwrap(), "a0V");
        assert_eq!(between(Some("a1"), Some("a2")).unwrap(), "a1V");
        assert_eq!(between(Some("a0V"), Some("a1")).unwrap(), "a0l");
        assert_eq!(between(Some("Zz"), Some("a0")).unwrap(), "ZzV");
        assert_eq!(between(Some("Zz"), Some("a1")).unwrap(), "a0");
        assert_eq!(between(None, Some("Y00")).unwrap(), "Xzzz");
        assert_eq!(between(Some("bzz"), None).unwrap(), "c000");
        assert_eq!(between(Some("a0"), Some("a0V")).unwrap(), "a0G");
        assert_eq!(between(Some("a0"), Some("a0G")).unwrap(), "a08");
        assert_eq!(between(Some("b125"), Some("b129")).unwrap(), "b127");
        assert_eq!(between(Some("a0"), Some("a1V")).unwrap(), "a1");
        assert_eq!(between(Some("Zz"), Some("a01")).unwrap(), "a0");
        assert_eq!(between(None, Some("a0V")).unwrap(), "a0");
        assert_eq!(between(None, Some("b999")).unwrap(), "b99");
        assert_eq!(
            between(None, Some("A00000000000000000000000000"))
                .unwrap_err()
                .0,
            "invalid order key: A00000000000000000000000000"
        );
        assert_eq!(
            between(None, Some("A000000000000000000000000001")).unwrap(),
            "A000000000000000000000000000V"
        );
        assert_eq!(
            between(Some("zzzzzzzzzzzzzzzzzzzzzzzzzzy"), None).unwrap(),
            "zzzzzzzzzzzzzzzzzzzzzzzzzzz"
        );
        assert_eq!(
            between(Some("zzzzzzzzzzzzzzzzzzzzzzzzzzz"), None).unwrap(),
            "zzzzzzzzzzzzzzzzzzzzzzzzzzzV"
        );
        assert_eq!(
            between(Some("a00"), None).unwrap_err().0,
            "invalid order key: a00"
        );
        assert_eq!(
            between(Some("a00"), Some("a1")).unwrap_err().0,
            "invalid order key: a00"
        );
        assert_eq!(
            between(Some("0"), Some("1")).unwrap_err().0,
            "invalid order key head: 0"
        );
        // 4.0.0: neighbours out of order are swapped, a digit outside the alphabet reads 0.
        assert_eq!(between(Some("a1"), Some("a0")).unwrap(), "a0V");
        assert_eq!(between(Some("a1-"), Some("a2")).unwrap(), "a1V");
        assert_eq!(between(Some("a~"), None).unwrap(), "a1");
        assert_eq!(between(Some("b00"), Some("a5")).unwrap(), "a6");
    }

    #[test]
    fn n_keys_in_order() {
        use super::orders_between;
        assert_eq!(orders_between(None, None, 0).unwrap(), Vec::<String>::new());
        assert_eq!(orders_between(None, None, 3).unwrap(), ["a0", "a1", "a2"]);
        assert_eq!(orders_between(None, Some("a0"), 2).unwrap(), ["Zy", "Zz"]);
        let keys = orders_between(Some("a0"), Some("a2"), 5).unwrap();
        assert!(keys.windows(2).all(|w| w.first() < w.last()));
        assert!(keys.iter().all(|k| k.as_str() > "a0" && k.as_str() < "a2"));
        assert_eq!(orders_between(Some("a0"), Some("a0"), 1).unwrap(), ["a00V"]);
    }

    #[test]
    fn same_neighbours_go_after_both() {
        assert_eq!(order_between(Some("a0"), Some("a0")).unwrap(), "a00V");
        assert_eq!(order_between(Some("a0-"), Some("a01")).unwrap(), "a00V");
    }
}
