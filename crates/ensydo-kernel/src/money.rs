//! `money.ts`: a price the way Ensydo writes it, the amount, a small space, the currency sign.
//! Tests: `packages/core/src/money.test.ts` (on the shim).
//!
//! The TS uses `Intl.NumberFormat`; this has no Intl. Ensydo's languages are English and German,
//! and what follows mirrors Intl for those (checked against Node): the grouping and decimal
//! separators by locale (`de-CH`, `de-LI` and `de-AT` have their own), and the currency's narrow
//! symbol from a table (Swiss German writes the euro as `EUR`). Other locales read as English;
//! other currencies show their code (upper case), as Intl does for one without a narrow symbol
//! of its own. Where Intl throws a `RangeError` for a code that isn't three letters, this writes
//! the code.

use crate::js::number_to_string;

/// `money.ts` `SMALL_SPACE`: U+202F, a narrow no-break space.
const SMALL_SPACE: char = '\u{202f}';

/// The narrow symbols of `Intl`'s `currencyDisplay: 'narrowSymbol'` for the currencies in use.
const SYMBOLS: &[(&str, &str)] = &[
    ("EUR", "€"),
    ("USD", "$"),
    ("GBP", "£"),
    ("JPY", "¥"),
    ("CNY", "¥"),
    ("CHF", "CHF"),
    ("CAD", "$"),
    ("AUD", "$"),
    ("SEK", "kr"),
    ("NOK", "kr"),
    ("DKK", "kr"),
    ("PLN", "zł"),
    ("CZK", "Kč"),
    ("INR", "₹"),
    ("BRL", "R$"),
];

/// A German locale's region (`de-CH` → `CH`, upper case), `None` for another language;
/// `Some("")` for German without one.
fn german_region(locale: &str) -> Option<String> {
    let mut parts = locale.split(['-', '_']);
    if !parts.next().is_some_and(|l| l.eq_ignore_ascii_case("de")) {
        return None;
    }
    Some(
        parts
            .find(|p| p.len() == 2 && p.bytes().all(|b| b.is_ascii_alphabetic()))
            .map(str::to_ascii_uppercase)
            .unwrap_or_default(),
    )
}

/// The group and decimal separators of a locale: `de-CH`/`de-LI` use `'` and `.`, `de-AT` a
/// no-break space and `,`, other German `.` and `,`, everything else `,` and `.`.
fn separators(locale: &str) -> (char, char) {
    match german_region(locale).as_deref() {
        None => (',', '.'),
        Some("CH" | "LI") => ('\'', '.'),
        Some("AT") => ('\u{A0}', ','),
        Some(_) => ('.', ','),
    }
}

/// The integer and fraction digits of a non-negative finite number's shortest representation,
/// exponent forms expanded.
fn digits(n: f64) -> (String, String) {
    let s = number_to_string(n);
    let (mantissa, exp) = match s.split_once('e') {
        Some((m, e)) => (m, e.parse::<i64>().unwrap_or(0)),
        None => (s.as_str(), 0),
    };
    let (int, frac) = mantissa.split_once('.').unwrap_or((mantissa, ""));
    let all = format!("{int}{frac}");
    let point = i64::try_from(int.len()).unwrap_or(0).saturating_add(exp);
    if point <= 0 {
        let zeros = "0".repeat(usize::try_from(point.saturating_neg()).unwrap_or(0));
        ("0".to_owned(), format!("{zeros}{all}"))
    } else {
        let point = usize::try_from(point).unwrap_or(0);
        if point >= all.len() {
            let pad = "0".repeat(point.saturating_sub(all.len()));
            (format!("{all}{pad}"), String::new())
        } else {
            let (i, f) = all.split_at_checked(point).unwrap_or((&all, ""));
            (i.to_owned(), f.to_owned())
        }
    }
}

/// Integer and fraction digit strings rounded half away from zero to 2 decimals (on the
/// shortest decimal digits, not the binary value).
fn round2(int: &str, frac: &str) -> (String, String) {
    let mut kept: Vec<char> = frac.chars().take(2).collect();
    while kept.len() < 2 {
        kept.push('0');
    }
    let up = frac.chars().nth(2).is_some_and(|c| c >= '5');
    let mut all: Vec<u32> = int
        .chars()
        .chain(kept)
        .map(|c| c.to_digit(10).unwrap_or(0))
        .collect();
    if up {
        let mut carry = true;
        for d in all.iter_mut().rev() {
            if !carry {
                break;
            }
            if *d == 9 {
                *d = 0;
            } else {
                *d = d.saturating_add(1);
                carry = false;
            }
        }
        if carry {
            all.insert(0, 1);
        }
    }
    let text: String = all
        .iter()
        .filter_map(|d| char::from_digit(*d, 10))
        .collect();
    let split = text.len().saturating_sub(2);
    let (i, f) = text.split_at_checked(split).unwrap_or((&text, ""));
    (i.to_owned(), f.to_owned())
}

/// Groups an integer's digits by three.
fn group(int: &str, sep: char) -> String {
    let n = int.chars().count();
    let mut out = String::new();
    for (i, c) in int.chars().enumerate() {
        if i > 0 && n.saturating_sub(i) % 3 == 0 {
            out.push(sep);
        }
        out.push(c);
    }
    out
}

/// `money.ts` `formatMoney`: the amount (whole ones without decimals, else two, rounded half
/// away from zero on the shortest decimal digits, grouped by the locale's separators), a
/// U+202F, and the currency's narrow symbol (its code when the table has none). `NaN` and the
/// infinities read as Intl writes them: `NaN`, `∞`, `-∞`.
#[must_use]
pub fn format_money(amount: f64, currency: &str, locale: &str) -> String {
    // Intl reads the code in any case; Swiss German writes the euro by its code.
    let code = currency.to_ascii_uppercase();
    let swiss_euro = code == "EUR" && german_region(locale).as_deref() == Some("CH");
    let symbol = SYMBOLS
        .iter()
        .find(|(c, _)| *c == code && !swiss_euro)
        .map_or(code.as_str(), |(_, s)| s);
    let number = if amount.is_nan() {
        "NaN".to_owned()
    } else {
        let sign = if amount.is_sign_negative() { "-" } else { "" };
        if amount.is_infinite() {
            format!("{sign}∞")
        } else {
            let (group_sep, decimal_sep) = separators(locale);
            let abs = amount.abs();
            let (int, frac) = digits(abs);
            let whole = frac.chars().all(|c| c == '0');
            let (int, frac) = if whole {
                (int, String::new())
            } else {
                round2(&int, &frac)
            };
            let int = group(int.trim_start_matches('0'), group_sep);
            let int = if int.is_empty() { "0".to_owned() } else { int };
            if whole {
                format!("{sign}{int}")
            } else {
                format!("{sign}{int}{decimal_sep}{frac}")
            }
        }
    };
    format!("{number}{SMALL_SPACE}{symbol}")
}

#[cfg(test)]
mod tests {
    use super::format_money;

    #[test]
    fn puts_the_sign_after_the_amount_after_a_small_space_in_every_language() {
        assert_eq!(format_money(4.0, "EUR", "en-GB"), "4\u{202f}€");
        assert_eq!(format_money(40.0, "EUR", "en"), "40\u{202f}€");
        assert_eq!(format_money(4.0, "EUR", "de-DE"), "4\u{202f}€");
    }

    #[test]
    fn keeps_two_decimals_for_partial_amounts_in_the_languages_separator() {
        assert_eq!(format_money(3.33, "EUR", "en"), "3.33\u{202f}€");
        assert_eq!(format_money(4.5, "EUR", "de-DE"), "4,50\u{202f}€");
    }

    #[test]
    fn writes_other_currencies_by_their_sign_too() {
        assert_eq!(format_money(5.0, "USD", "en"), "5\u{202f}$");
        assert_eq!(format_money(5.0, "XYZ", "en"), "5\u{202f}XYZ");
    }

    #[test]
    fn groups_rounds_and_expands() {
        assert_eq!(
            format_money(1_234_567.5, "EUR", "en"),
            "1,234,567.50\u{202f}€"
        );
        assert_eq!(
            format_money(1_234_567.5, "EUR", "de-DE"),
            "1.234.567,50\u{202f}€"
        );
        assert_eq!(
            format_money(1_234_567.5, "EUR", "de-CH"),
            "1'234'567.50\u{202f}EUR"
        );
        assert_eq!(
            format_money(1_234_567.5, "eur", "de-LI"),
            "1'234'567.50\u{202f}€"
        );
        assert_eq!(
            format_money(1_234_567.5, "USD", "de-AT"),
            "1\u{a0}234\u{a0}567,50\u{202f}$"
        );
        assert_eq!(format_money(1000.0, "EUR", "en"), "1,000\u{202f}€");
        assert_eq!(format_money(-3.335, "EUR", "en"), "-3.34\u{202f}€");
        assert_eq!(format_money(0.125, "EUR", "en"), "0.13\u{202f}€");
        assert_eq!(format_money(0.999, "EUR", "en"), "1.00\u{202f}€");
        assert_eq!(format_money(999.999, "EUR", "en"), "1,000.00\u{202f}€");
        assert_eq!(format_money(0.001, "EUR", "en"), "0.00\u{202f}€");
        assert_eq!(
            format_money(1e21, "EUR", "en"),
            "1,000,000,000,000,000,000,000\u{202f}€"
        );
        assert_eq!(format_money(f64::NAN, "EUR", "en"), "NaN\u{202f}€");
        assert_eq!(format_money(f64::NEG_INFINITY, "EUR", "en"), "-∞\u{202f}€");
    }
}
