//! Port of the TS core's `order.ts`: fractional order keys, on a port of the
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
/// The last digit, and the head of the longest keys above.
const TOP: u16 = b'z' as u16;
/// The heads: `A` to `Z` below, `a` to `z` above.
const FIRST: u16 = b'A' as u16;
const LAST_BELOW: u16 = b'Z' as u16;
const FIRST_ABOVE: u16 = b'a' as u16;

type Key = Vec<u16>;

fn utf16(s: &str) -> Key {
    let mut k = Key::with_capacity(s.len());
    for unit in s.encode_utf16() {
        k.push(unit);
    }
    k
}

fn text(k: &[u16]) -> String {
    String::from_utf16_lossy(k)
}

/// An error about `key`. Compiled once, as the steps below are: they're in every app's core.
#[cold]
#[inline(never)]
fn invalid(what: &str, key: &[u16]) -> OrderError {
    OrderError([what, &text(key)].concat())
}

/// `getDigitIndex(digits)[c]`: a byte table, so a character outside the digits reads 0. Past
/// a byte JS reads `undefined`: an error here.
fn index_of(c: u16) -> Result<usize> {
    if c > 255 {
        return Err(invalid("invalid order key digit: ", &[c]));
    }
    let at = DIGITS.iter().position(|d| u16::from(*d) == c);
    Ok(at.unwrap_or(0))
}

/// `digits[i]`, for the `i` that are one.
fn digit(i: usize) -> u16 {
    DIGITS.get(i).map_or(TOP, |d| u16::from(*d))
}

/// `midpoint(a, b, digits)`, put after what's in `out`.
fn midpoint(out: &mut Key, mut a: &[u16], mut b: Option<&[u16]>) -> Result<()> {
    for _ in 0..=10_000 {
        if let Some(b) = b
            && a >= b
        {
            return Err(invalid(&[&text(a), " >= "].concat(), b));
        }
        if a.last() == Some(&ZERO) || b.is_some_and(|b| b.last() == Some(&ZERO)) {
            return Err(invalid("trailing zero", &[]));
        }
        let mut digit_b = DIGITS.len();
        if let Some(to) = b {
            // What both start with (`a` as if zeros came after it) stays.
            let padded = a.iter().chain(std::iter::repeat(&ZERO));
            let same = to.iter().zip(padded).take_while(|(b, a)| a == b).count();
            let (start, rest) = to.split_at_checked(same).unwrap_or((to, &[]));
            if same > 0 {
                out.extend_from_slice(start);
                a = a.get(same..).unwrap_or_default();
                b = Some(rest);
                continue;
            }
            // (Not empty: it's after `a`.)
            digit_b = index_of(to.first().copied().unwrap_or(ZERO))?;
        }
        let digit_a = a.first().map_or(Ok(0), |c| index_of(*c))?;
        if digit_b > digit_a + 1 {
            out.push(digit((digit_a + digit_b).div_ceil(2)));
            return Ok(());
        }
        if let Some([first, _, ..]) = b {
            out.push(*first);
            return Ok(());
        }
        out.push(digit(digit_a));
        a = a.get(1..).unwrap_or_default();
        b = None;
    }
    Err(invalid("order key too long", &[]))
}

/// `getIntegerPart(key)`, by `getIntegerLength(head)`, and what comes after it.
fn split(key: &[u16]) -> Result<(&[u16], &[u16])> {
    let head = key.first().copied().unwrap_or(0);
    let len = match u8::try_from(head) {
        Ok(h @ b'a'..=b'z') => h - b'a',
        Ok(h @ b'A'..=b'Z') => b'Z' - h,
        _ if key.is_empty() => return Err(invalid("invalid order key head: undefined", &[])),
        _ => return Err(invalid("invalid order key head: ", &[head])),
    };
    key.split_at_checked(usize::from(len) + 2)
        .ok_or_else(|| invalid("invalid order key: ", key))
}

/// Whether it's `"A" + digits[0].repeat(26)`: the smallest integer part.
fn is_smallest(int: &[u16]) -> bool {
    int.len() == 27 && int.first() == Some(&FIRST) && int.iter().skip(1).all(|d| *d == ZERO)
}

/// `validateOrderKey(key)`
fn validate(key: &[u16]) -> Result<()> {
    if is_smallest(key) || split(key)?.1.last() == Some(&ZERO) {
        return Err(invalid("invalid order key: ", key));
    }
    Ok(())
}

/// `incrementInteger(x)` (`up`) and `decrementInteger(x)`, for an integer part ([`split`]):
/// `None` past the largest and before the smallest.
fn step(x: &[u16], up: bool) -> Result<Option<Key>> {
    let mut out = x.to_vec();
    let (from, to) = if up { (TOP, ZERO) } else { (ZERO, TOP) };
    for d in out.iter_mut().skip(1).rev() {
        let i = index_of(*d)?;
        // (A character that isn't a digit reads 0, as the zero does.)
        if i == index_of(from)? {
            *d = to;
            continue;
        }
        *d = digit(if up { i + 1 } else { i - 1 });
        return Ok(Some(out));
    }
    // All of them went over: the head is the next one, with a digit more or less.
    let Some(head) = out.first_mut() else {
        return Ok(None);
    };
    if *head == if up { TOP } else { FIRST } {
        return Ok(None);
    }
    if up && *head == LAST_BELOW {
        return Ok(Some(vec![FIRST_ABOVE, ZERO]));
    }
    if !up && *head == FIRST_ABOVE {
        return Ok(Some(vec![LAST_BELOW, TOP]));
    }
    *head = if up { *head + 1 } else { *head - 1 };
    // Above, a later letter has more digits; below, an earlier one.
    if up == (*head >= FIRST_ABOVE) {
        out.push(to);
    } else {
        out.pop();
    }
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
    let (mut out, after, before) = match (&a, &b) {
        (None, None) => return Ok("a0".to_owned()),
        (None, Some(b)) => {
            let (ib, fb) = split(b)?;
            if !is_smallest(ib) {
                let int = if fb.is_empty() {
                    step(ib, false)?.ok_or_else(|| invalid("cannot decrement any more", &[]))?
                } else {
                    ib.to_vec()
                };
                return Ok(text(&int));
            }
            (ib.to_vec(), &[][..], Some(fb))
        }
        (Some(a), b) => {
            let (ia, fa) = split(a)?;
            let same = match b {
                Some(b) => Some(split(b)?).filter(|(ib, _)| *ib == ia),
                None => None,
            };
            if same.is_none() {
                match step(ia, true)? {
                    Some(i) if b.as_ref().is_none_or(|b| i < *b) => return Ok(text(&i)),
                    None if b.is_some() => return Err(invalid("cannot increment any more", &[])),
                    _ => {}
                }
            }
            (ia.to_vec(), fa, same.map(|(_, fb)| fb))
        }
    };
    midpoint(&mut out, after, before)?;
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
