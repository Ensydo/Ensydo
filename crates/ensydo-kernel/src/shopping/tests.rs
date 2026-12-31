use super::*;

const LIST: &str = include_str!("../../data/shopping-words.txt");
/// `@de`/`@en`, then `group: what's typed, …`.
const CHECK: &str = include_str!("../../data/shopping-check.txt");

fn place(words: &Words, typed: &str) -> Option<String> {
    place_of(&read(typed), words, &|_| None)
}

/// `(typed, its group)` of a language's check words. "Milch 1,5%" keeps its comma: only a comma
/// before a space parts two.
fn check(language: &str) -> Vec<(&'static str, &'static str)> {
    let mut at = "";
    let mut out = Vec::new();
    for line in CHECK.lines().filter(|l| !l.starts_with('#')) {
        if let Some(l) = line.strip_prefix('@') {
            at = l;
        } else if at == language {
            let (group, typed) = line.split_once(": ").unwrap();
            out.extend(typed.split(", ").map(|t| (t, group)));
        }
    }
    out
}

/// At least 95 of 100 land right, in each language.
#[test]
fn real_shopping_words_land_right() {
    let words = Words::parse(LIST);
    for language in ["de", "en"] {
        let all = check(language);
        let wrong: Vec<_> = all
            .iter()
            .filter(|(typed, group)| place(&words, typed).as_deref() != Some(group))
            .map(|(typed, group)| format!("{typed}: {:?}, not {group}", place(&words, typed)))
            .collect();
        assert!(all.len() >= 300, "{language}");
        assert!(wrong.len() * 100 <= all.len() * 5, "{language}: {wrong:#?}");
    }
}

/// A word stands in one group only: the first would win quietly.
#[test]
fn no_word_is_in_two_groups() {
    let mut seen = std::collections::BTreeMap::new();
    let mut twice = Vec::new();
    let mut group = "";
    for line in LIST.lines().map(str::trim).filter(|l| !l.starts_with('#')) {
        if let Some(head) = line.strip_prefix('@') {
            group = head.split_once(' ').unwrap().0;
            assert!(group_of(group).is_some(), "{group}");
            continue;
        }
        for w in line.split(',').map(str::trim).filter(|w| !w.is_empty()) {
            let word: String = letters(w).chars().filter(|c| c.is_alphanumeric()).collect();
            if let Some(before) = seen.insert(word, group).filter(|b| *b != group) {
                twice.push(format!("{w}: {before} and {group}"));
            }
        }
    }
    assert!(twice.is_empty(), "{}", twice.join("\n"));
}

/// What isn't the thing stays out of what's remembered, and of buying it again.
#[test]
fn amounts_brackets_and_what_follows_are_not_the_thing() {
    for (typed, key, title) in [
        ("2 l Milch", "milch", "Milch"),
        ("Milch 2 Flaschen", "milch", "Milch"),
        ("Butter (Weidemilch)", "butter", "Butter"),
        ("500g mince", "mince", "mince"),
        ("2x Eier, Größe L", "eier", "Eier"),
        ("½ Brot", "brot", "Brot"),
        ("Joghurt mit Erdbeeren", "joghurt", "Joghurt"),
        ("3 loaves of rye bread", "rye bread", "rye bread"),
        ("bin bags", "bin bags", "bin bags"),
        ("noch 1 Käse", "kase", "Käse"),
        ("KAESE", "kase", "KAESE"),
        ("7up", "7up", "7up"),
        ("Glas", "glas", "Glas"),
    ] {
        let thing = read(typed);
        assert_eq!(thing.key().as_deref(), Some(key), "{typed}");
        assert_eq!(thing.title, title, "{typed}");
    }
    for typed in ["", "12", "🛒", "((", ")", ",", &"x".repeat(61)] {
        assert_eq!(read(typed).key(), None, "{typed}");
    }
}

/// A compound is what it ends in, unless it's a word of its own.
#[test]
fn compounds_and_mistakes() {
    let words = Words::parse(LIST);
    for (typed, group) in [
        ("Milch", Some("dairy")),
        ("Hafermilch", Some("drinks")),
        ("Ziegenmilch", Some("dairy")),
        ("Kokosmilch", Some("pantry")),
        ("Heumilchkäse", Some("dairy")),
        ("Tomatenketchup", Some("pantry")),
        ("Schokoladeneis", Some("frozen")),
        ("Reis", Some("pantry")),
        ("Kase", Some("dairy")),
        ("Kaese", Some("dairy")),
        ("Brokoli", Some("produce")),
        ("brocolli", Some("produce")),
        ("Spagetti", Some("pantry")),
        ("Zuchini", Some("produce")),
        ("Jogurt", Some("dairy")),
        ("yoghourt", Some("dairy")),
        ("tomatos", Some("produce")),
        ("Schnürsenkel", None),
        ("birthday card", Some("household")),
        ("Geburtstagskarte", None),
        ("Schrauben", None),
        ("Blumenerde", Some("household")),
        ("screwdriver", None),
        ("envelopes", Some("household")),
        ("Briefmarken", Some("household")),
        ("xyz", None),
        // A short word at the end of another isn't in it.
        ("Bügeleisen", Some("household")),
        ("Waffeleisen", None),
        ("Ausweis", None),
        ("Preis", None),
        ("Eisen", Some("care")),
        ("Dokumente", None),
        ("Instrumente", None),
        ("Dettol", Some("household")),
        ("Parasol", None),
        ("Töpfe", Some("household")),
        ("Topfen", Some("dairy")),
        ("chair", None),
        ("Toaster", Some("household")),
        ("Kohle", Some("household")),
        ("Himbeereis", Some("frozen")),
        ("Kürbiskernöl", Some("pantry")),
        ("Entenkeule", Some("meat")),
    ] {
        assert_eq!(place(&words, typed).as_deref(), group, "{typed}");
    }
}

/// What the list has learned goes before the word list, for the word, its plural and what ends
/// in it.
#[test]
fn learned_goes_first() {
    let words = Words::parse(LIST);
    let learned = |k: &str| match k {
        "tofu" => Some("produce".to_owned()),
        "schnursenkel" => Some("their-own-section".to_owned()),
        _ => None,
    };
    let at = |typed: &str| place_of(&read(typed), &words, &learned);
    assert_eq!(at("200 g Tofu").as_deref(), Some("produce"));
    assert_eq!(at("organic tofu").as_deref(), Some("produce"));
    assert_eq!(
        at("schwarze Schnürsenkel").as_deref(),
        Some("their-own-section")
    );
    assert_eq!(at("Butter").as_deref(), Some("dairy"));
    assert_eq!(
        place_of(&read("Schnürsenkel"), &Words::parse(""), &learned).as_deref(),
        Some("their-own-section")
    );
}

/// Anyone in a list can put a long text in it: each member's app sorts it, and must not hang.
#[test]
fn a_long_text_is_a_note_nobody_waits_for() {
    let words = Words::parse(LIST);
    let long = 400_000;
    for typed in [
        "Vollmilch Butter ".repeat(long / 17),
        "Milch".repeat(long / 5),
        "x".repeat(long),
        "nudeln-".repeat(long / 7),
    ] {
        assert_eq!(place(&words, &typed), None);
        assert_eq!(read(&typed).key(), None);
    }
    // What's in brackets or after a comma doesn't count, however long.
    let remark = "sehr wichtig ".repeat(long / 13);
    let dairy = Some("dairy".to_owned());
    assert_eq!(place(&words, &format!("Milch ({remark})")), dairy);
    assert_eq!(place(&words, &format!("Milch, {remark}")), dairy);
}

#[test]
fn groups_have_names_in_both_languages() {
    assert_eq!(group_named(" kühlregal ").map(|g| g.key), Some("chilled"));
    assert_eq!(group_named("Gemüse").map(|g| g.key), Some("produce"));
    assert_eq!(group_named("Baumarkt"), None);
    assert_eq!(shown_name("dairy", "Dairy", true), "Milchprodukte");
    assert_eq!(shown_name("dairy", "Milchprodukte", false), "Dairy");
    assert_eq!(shown_name("dairy", "Käsetheke", false), "Käsetheke");
    assert_eq!(shown_name("from-later", "Garden", true), "Garden");
}
