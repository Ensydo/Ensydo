//! Shopping lists (MwduwHc4): which group of a shop a thing typed into a list belongs to.
//!
//! Pure: the word list ([`Words`], `data/shopping-words.txt`) comes from the shell, which loads it
//! only once a list needs it. The records' side (the list's groups, what it has learned, sorting,
//! buying again) is `repo/shopping.rs`. New here, with no TS twin.

mod words;

pub use words::{WordList, Words, word_list};

use unicode_normalization::char::{canonical_combining_class, decompose_canonical};

use crate::matching::letter;

/// A group of a shop: its key as stored (`SectionFields.group`), and its name in both of the
/// app's languages.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Group {
    /// What's stored. Part of the synced format: never renamed.
    pub key: &'static str,
    /// Its German name.
    pub de: &'static str,
    /// Its English name.
    pub en: &'static str,
}

const fn group(key: &'static str, de: &'static str, en: &'static str) -> Group {
    Group { key, de, en }
}

/// Where what nobody knows goes.
pub const OTHER: &str = "other";

/// The groups, in the order of most shops (a new one goes in there), [`OTHER`] last.
pub const GROUPS: [Group; 16] = [
    group("produce", "Obst und Gemüse", "Fruit and vegetables"),
    group("bakery", "Brot und Backwaren", "Bakery"),
    group("dairy", "Milchprodukte", "Dairy"),
    group("meat", "Fleisch und Fisch", "Meat and fish"),
    group("chilled", "Kühlregal", "Chilled"),
    group("frozen", "Tiefkühl", "Frozen"),
    group("pantry", "Vorräte", "Pantry"),
    group("baking", "Backen und Gewürze", "Baking and spices"),
    group(
        "breakfast",
        "Frühstück und Aufstriche",
        "Breakfast and spreads",
    ),
    group("snacks", "Süßes und Snacks", "Sweets and snacks"),
    group("drinks", "Getränke", "Drinks"),
    group("household", "Haushalt", "Household"),
    group("care", "Drogerie", "Health and beauty"),
    group("baby", "Baby", "Baby"),
    group("pets", "Tierbedarf", "Pets"),
    group(OTHER, "Sonstiges", "Other"),
];

/// The group stored as `key`, and its place in [`GROUPS`]; none for one a newer app made.
#[must_use]
pub fn group_of(key: &str) -> Option<(usize, &'static Group)> {
    GROUPS.iter().enumerate().find(|(_, g)| g.key == key)
}

/// The group a section with this name is, when a list becomes a shopping list: either language's
/// name, or what people call it for short.
#[must_use]
pub fn group_named(name: &str) -> Option<&'static Group> {
    const SHORT: [(&str, &str); 27] = [
        ("produce", "obst & gemüse"),
        ("produce", "gemüse und obst"),
        ("produce", "obst"),
        ("produce", "gemüse"),
        ("produce", "fruit & vegetables"),
        ("produce", "fruit and veg"),
        ("produce", "fruit & veg"),
        ("produce", "produce"),
        ("bakery", "brot"),
        ("bakery", "backwaren"),
        ("bakery", "bread"),
        ("dairy", "molkereiprodukte"),
        ("dairy", "milch"),
        ("meat", "fleisch"),
        ("meat", "meat"),
        ("meat", "meat & fish"),
        ("meat", "fleisch & fisch"),
        ("frozen", "tiefkühlkost"),
        ("frozen", "tk"),
        ("pantry", "vorrat"),
        ("baking", "gewürze"),
        ("baking", "spices"),
        ("snacks", "snacks"),
        ("snacks", "süßigkeiten"),
        ("care", "hygiene"),
        ("care", "toiletries"),
        ("pets", "tiere"),
    ];
    let name = fold(name.trim());
    let is = |n: &str| fold(n) == name;
    GROUPS.iter().find(|g| is(g.de) || is(g.en)).or_else(|| {
        let (key, _) = SHORT.iter().find(|(_, n)| is(n))?;
        group_of(key).map(|(_, g)| g)
    })
}

/// A section's name as shown: a group nobody has renamed (its name is still ours, in either
/// language) is in the reader's, so people sharing a list each read their own.
#[must_use]
pub fn shown_name<'n>(key: &str, name: &'n str, german: bool) -> &'n str {
    match group_of(key) {
        Some((_, g)) if name == g.de || name == g.en => {
            if german {
                g.de
            } else {
                g.en
            }
        }
        _ => name,
    }
}

/// Words for an amount or a package: not what's bought when they stand before it or by an amount
/// ("2 cans of beans", "Milch 2 Flaschen"), unless they're all there is ("Glas"). Elsewhere they
/// belong to it ("bin bags").
/// (Folded as [`letters`] does.)
const UNITS: &[&str] = &[
    "l",
    "ltr",
    "liter",
    "litre",
    "litres",
    "liters",
    "ml",
    "cl",
    "dl",
    "g",
    "gr",
    "gramm",
    "gram",
    "grams",
    "kg",
    "kilo",
    "kilos",
    "kilogramm",
    "mg",
    "pfund",
    "pfd",
    "lb",
    "lbs",
    "pound",
    "pounds",
    "oz",
    "ounce",
    "ounces",
    "pint",
    "pints",
    "gallon",
    "gallons",
    "quart",
    "x",
    "mal",
    "st",
    "stk",
    "stck",
    "stuck",
    "stucke",
    "stucker",
    "pc",
    "pcs",
    "piece",
    "pieces",
    "pack",
    "packs",
    "packung",
    "packungen",
    "packet",
    "packets",
    "pkt",
    "paket",
    "pakete",
    "pck",
    "pkg",
    "packchen",
    "package",
    "packages",
    "dose",
    "dosen",
    "can",
    "cans",
    "tin",
    "tins",
    "flasche",
    "flaschen",
    "fl",
    "bottle",
    "bottles",
    "bund",
    "bunde",
    "bunch",
    "bunches",
    "becher",
    "tub",
    "tubs",
    "pot",
    "pots",
    "glas",
    "glaser",
    "jar",
    "jars",
    "tute",
    "tuten",
    "bag",
    "bags",
    "sack",
    "netz",
    "netze",
    "beutel",
    "kasten",
    "kiste",
    "kisten",
    "crate",
    "crates",
    "karton",
    "kartons",
    "carton",
    "cartons",
    "box",
    "boxes",
    "schachtel",
    "schachteln",
    "tube",
    "tuben",
    "tubes",
    "rolle",
    "rollen",
    "scheibe",
    "scheiben",
    "slice",
    "slices",
    "tafel",
    "tafeln",
    "stange",
    "stangen",
    "kopf",
    "head",
    "heads",
    "zehe",
    "zehen",
    "clove",
    "cloves",
    "loaf",
    "loaves",
    "stick",
    "sticks",
    "tasse",
    "tassen",
    "cup",
    "cups",
    "el",
    "tl",
    "tbsp",
    "tsp",
    "prise",
    "pinch",
    "dozen",
    "dutzend",
    "paar",
    "pair",
    "sixpack",
    "multipack",
    "of",
    "a",
    "an",
    "ein",
    "eine",
    "einen",
    "einmal",
    "the",
    "some",
    "etwas",
    "ca",
];

/// Words that say nothing about where it is, wherever they stand.
const FILLERS: &[&str] = &[
    "mehr", "more", "noch", "neu", "neur", "neus", "new", "bitte", "please", "gross", "grosse",
    "grosser", "grosses", "klein", "kleine", "kleiner", "kleines", "large", "small", "big",
];

/// What follows says more about the thing before it ("Joghurt mit Erdbeeren", "cake for Ana").
const AFTER: &[&str] = &[
    "mit", "ohne", "fur", "zum", "zur", "vom", "von", "aus", "in", "im", "oder", "und", "with",
    "without", "for", "from", "or", "and",
];

const FROZEN: &[&str] = &[
    "tk",
    "tiefkuhl",
    "tiefgekuhlt",
    "tiefgekuhlte",
    "tiefgekuhlter",
    "gefroren",
    "gefrorene",
    "gefrorener",
    "gefrorenes",
    "tiefgefroren",
    "tiefgefrorene",
    "frozen",
];

/// Kept in a tin or a jar, or dried: what's fresh otherwise is with what keeps.
const KEPT: &[&str] = &[
    "dose",
    "dosen",
    "can",
    "cans",
    "canned",
    "tin",
    "tins",
    "tinned",
    "konserve",
    "getrocknet",
    "getrocknete",
    "getrockneter",
    "getrocknetes",
    "dried",
    "eingelegt",
    "eingelegte",
    "pickled",
];

/// `text` in lower case, without accents, ß as ss, ä as a. Not search's
/// [`fold`](crate::matching::fold): that takes compatibility characters apart too, whose tables
/// are 48 KB in a build that has no search.
fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut put = |c: char| match letter(c) {
        Some(s) => out.push_str(s),
        None => out.push(c),
    };
    for c in text.chars() {
        if c.is_ascii() {
            put(c.to_ascii_lowercase());
        } else {
            decompose_canonical(c, |d| {
                if canonical_combining_class(d) == 0 {
                    d.to_lowercase().for_each(&mut put);
                }
            });
        }
    }
    out
}

/// `text` as the lookup compares it: lower case, without accents, an umlaut as its vowel however
/// it's written (ä and ae, ö and oe, ü and ue), ß as ss.
///
/// What a list has learned is stored by what this and [`Thing::key`] give: a change to either
/// makes lists forget.
#[must_use]
pub fn letters(text: &str) -> String {
    let folded = fold(text);
    let mut out = String::with_capacity(folded.len());
    for c in folded.chars() {
        if c != 'e' || !matches!(out.chars().next_back(), Some('a' | 'o' | 'u')) {
            out.push(c);
        }
    }
    out
}

/// What was typed, read: the words that say what it is.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Thing {
    /// Its words folded ([`letters`]), without amounts, packages and what comes after.
    pub words: Vec<String>,
    /// The same words as typed, for buying it again: "2 l Milch" is "Milch".
    pub title: String,
    /// Everything typed but amounts and brackets, in one ("halfandhalf").
    whole: String,
    /// It's frozen.
    frozen: bool,
    /// It's in a tin or a jar, or dried.
    kept: bool,
}

/// The longest key kept for a thing (characters): anything longer is a note, not a word to learn.
const KEY_MAX: usize = 60;

/// The most words, and bytes of them, that are looked up: anything longer is a note, and trying
/// each run of its words, each ending of a word, would hold everyone in the list up.
const WORDS_MAX: usize = 12;
const BYTES_MAX: usize = 200;

impl Thing {
    /// What the list remembers it by: its words. None for one without a letter, or too long.
    #[must_use]
    pub fn key(&self) -> Option<String> {
        let key = self.words.join(" ");
        (key.chars().count() <= KEY_MAX && key.chars().any(char::is_alphabetic)).then_some(key)
    }
}

/// `text` without what's in brackets.
fn without_brackets(text: &str) -> String {
    let mut depth = 0_u32;
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '(' | '[' => {
                depth += 1;
                out.push(' ');
            }
            ')' | ']' => depth = depth.saturating_sub(1),
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    out
}

/// An amount: "2", "1,5", "½", "500g", "2x", "6er", "1/2".
fn is_amount(word: &str) -> bool {
    if !word.chars().any(char::is_numeric) {
        return false;
    }
    let unit = word.trim_start_matches(|c: char| c.is_numeric() || ".,/-⁄x×".contains(c));
    unit.is_empty() || unit == "er" || UNITS.contains(&unit)
}

/// Reads what was typed.
#[must_use]
pub fn read(typed: &str) -> Thing {
    let plain = without_brackets(typed);
    // Every word up to a comma or what comes after; what says how much apart.
    let mut all: Vec<(String, &str)> = Vec::new();
    let mut named: Vec<(String, &str)> = Vec::new();
    let mut whole = String::new();
    let mut cut = false;
    let mut by_amount = true;
    for raw in plain.split_whitespace() {
        // "1,5" is one word, "Milch, fettarm" two parts.
        let ends = raw.ends_with([',', ';', ':']);
        let bare = raw.trim_matches(|c: char| !c.is_alphanumeric());
        let word = letters(bare);
        if word.is_empty() {
            continue;
        }
        if !is_amount(&word) {
            whole.push_str(&word);
        }
        cut |= !named.is_empty() && AFTER.contains(&word.as_str());
        if cut {
            continue;
        }
        let amount = is_amount(&word) || (by_amount && UNITS.contains(&word.as_str()));
        if !amount && !FILLERS.contains(&word.as_str()) {
            named.push((word.clone(), bare));
        }
        by_amount = amount;
        all.push((word, bare));
        cut = ends && !named.is_empty();
    }
    let has = |of: &[&str]| {
        all.iter()
            .any(|(w, _)| w.split('-').any(|part| of.contains(&part)))
    };
    let (frozen, kept) = (has(FROZEN), has(KEPT));
    // Nothing but amounts and packages: then that's what's bought ("Box").
    let of = if named.is_empty() { all } else { named };
    Thing {
        words: of.iter().map(|(w, _)| w.clone()).collect(),
        title: of.iter().map(|(_, t)| *t).collect::<Vec<_>>().join(" "),
        whole,
        frozen,
        kept,
    }
}

/// The singulars `word` may be of, itself first, by German's and English's endings.
pub(crate) fn singulars(word: &str) -> Vec<String> {
    let mut out = vec![word.to_owned()];
    let mut add = |stem: Option<&str>, end: &str| {
        if let Some(stem) = stem.filter(|s| s.chars().count() >= 3) {
            let one = format!("{stem}{end}");
            if !out.contains(&one) {
                out.push(one);
            }
        }
    };
    add(word.strip_suffix("ies"), "y");
    add(word.strip_suffix("ves"), "f");
    add(word.strip_suffix('s'), "");
    add(word.strip_suffix("es"), "");
    add(word.strip_suffix('n'), "");
    add(word.strip_suffix("en"), "");
    add(word.strip_suffix("nen"), "");
    add(word.strip_suffix('e'), "");
    add(word.strip_suffix("er"), "");
    out
}

/// Whether two folded words are the same thing, one or several of it.
#[must_use]
pub fn same_word(a: &str, b: &str) -> bool {
    a == b || {
        let of = singulars(b);
        singulars(a).iter().any(|w| of.contains(w))
    }
}

/// The group of what was typed: what the list has learned (`learned`, by [`Thing::key`]) or the
/// word list says; none when neither knows it, or it's a long text. A longer run of its words says
/// more than a shorter one, what's learned more than the word list.
#[must_use]
pub fn place_of(
    thing: &Thing,
    words: &Words,
    learned: &dyn Fn(&str) -> Option<String>,
) -> Option<String> {
    let all = &thing.words;
    if all.len() > WORDS_MAX || all.iter().map(String::len).sum::<usize>() > BYTES_MAX {
        return None;
    }
    let learned_as = |run: &[String]| -> Option<String> {
        let (last, before) = run.split_last()?;
        singulars(last).iter().find_map(|w| {
            let key = before
                .iter()
                .chain(std::iter::once(w))
                .map(String::as_str)
                .collect::<Vec<_>>()
                .join(" ");
            learned(&key)
        })
    };
    if let Some(place) = learned_as(all) {
        return Some(place);
    }
    let known = words
        .exact(&thing.whole)
        .map(str::to_owned)
        .or_else(|| known(all, words, &learned_as));
    match known.as_deref() {
        Some("drinks" | "household" | "care" | "baby" | "pets" | "snacks") => known,
        // Ice cream is there already; anything else frozen is, whether or not it's known.
        _ if thing.frozen => Some("frozen".to_owned()),
        Some("produce" | "meat" | "dairy") if thing.kept => Some("pantry".to_owned()),
        _ => known,
    }
}

/// [`place_of`] by the words alone.
fn known(
    all: &[String],
    words: &Words,
    learned_as: &dyn Fn(&[String]) -> Option<String>,
) -> Option<String> {
    let of = |g: &'static str| Some(g.to_owned());
    // The whole of it, then what's left without its first words ("fresh chicken breast"), then
    // without its last ("Milch fettarm").
    let ahead = (0..all.len()).filter_map(|i| all.get(i..));
    let behind = (1..all.len()).rev().filter_map(|i| all.get(..i));
    for run in ahead.chain(behind) {
        if let Some(place) = learned_as(run) {
            return Some(place);
        }
        if let Some(g) = words.exact(&run.concat()) {
            return of(g);
        }
    }
    // Any word, the last first: in German and English that's the one that says what it is.
    for w in all.iter().rev() {
        if let Some(place) = learned_as(std::slice::from_ref(w)) {
            return Some(place);
        }
        if let Some(g) = words.exact(w).or_else(|| words.compound(w)) {
            return of(g);
        }
        for part in w.rsplit(|c: char| !c.is_alphanumeric()).filter(|p| p != w) {
            if let Some(g) = words.exact(part).or_else(|| words.compound(part)) {
                return of(g);
            }
        }
    }
    if let Some(g) = words
        .exact(&all.concat())
        .or_else(|| words.near(&all.concat()))
    {
        return of(g);
    }
    all.iter().rev().find_map(|w| words.near(w)).and_then(of)
}

#[cfg(test)]
mod tests;
