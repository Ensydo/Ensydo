//! The colour picker (`apps/web` `ColorSwatches.svelte` over `colors.ts`): No colour, the
//! palette, Custom with its hue and strength. A list's and a routine's colour is stored as a
//! palette name (`blue`) or a custom hue (`hue:200`, `hue:200:soft`), snapped to steps of 5.
//! The routine editor shows it in its model ([`super::routine_editor::Editor::colors`]); the list
//! editor asks [`picker`] for it with each pick, as the shell holds the colour.

use serde::{Deserialize, Serialize};

/// A colour swatch.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Swatch {
    /// Its name, as stored.
    pub color: String,
    /// Picked.
    pub on: bool,
}

/// A custom colour: its hue and strength.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomHue {
    /// 0–355, in steps of 5.
    pub hue: i64,
    /// Soft, else vivid.
    pub soft: bool,
}

/// The colour's swatches: No colour, the palette, Custom (with its hue and strength when picked).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorPanel {
    /// No colour is picked.
    pub none: bool,
    /// The palette's swatches.
    pub swatches: Vec<Swatch>,
    /// The custom colour, when it's picked.
    pub custom: Option<CustomHue>,
}

/// A pick in the colour picker.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "change")]
pub enum ColorChange {
    /// A swatch: a colour of the palette, or none.
    Color {
        /// Its name; none for No colour.
        color: Option<String>,
    },
    /// The Custom swatch: the colour's hue (else 200), as a custom colour.
    CustomColor,
    /// The custom colour's hue (the slider).
    Hue {
        /// 0–359; snapped to steps of 5.
        hue: i64,
    },
    /// The custom colour's strength: Soft, else Vivid.
    Soft {
        /// Soft.
        soft: bool,
    },
}

/// What the shell asks the list editor's picker: the colour it holds, and the pick, if any.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorInput {
    /// The colour as stored; none for No colour.
    #[serde(default)]
    pub color: Option<String>,
    /// The pick to apply to it.
    #[serde(default)]
    pub change: Option<ColorChange>,
}

/// The picker after a pick: the colour to keep (and save as it is) and the swatches.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ColorPicker {
    /// The colour as stored; none for No colour.
    pub color: Option<String>,
    /// The swatches, with the picked one on.
    pub panel: ColorPanel,
}

/// The colour picker for a colour the shell holds, after a pick (`ColorSwatches.svelte`).
#[must_use]
pub fn picker(input: ColorInput) -> ColorPicker {
    let color = match input.change {
        Some(change) => apply(input.color, change),
        None => input.color,
    };
    ColorPicker {
        panel: panel(color.as_deref()),
        color,
    }
}

/// The swatches for a colour: the one it is picked (a custom one with its hue and strength).
#[must_use]
pub fn panel(color: Option<&str>) -> ColorPanel {
    ColorPanel {
        none: color.is_none(),
        swatches: SWATCHES
            .iter()
            .map(|&c| Swatch {
                color: c.to_owned(),
                on: color == Some(c),
            })
            .collect(),
        custom: custom_of(color),
    }
}

/// A colour after a pick (`ColorSwatches.svelte`'s handlers): a palette name this version doesn't
/// know is refused; Custom starts from the colour's hue (gray's purple-ish, else 200).
#[must_use]
pub fn apply(color: Option<String>, change: ColorChange) -> Option<String> {
    match change {
        ColorChange::Color { color: None } => None,
        ColorChange::Color { color: Some(c) } if SWATCHES.contains(&c.as_str()) => Some(c),
        ColorChange::Color { .. } => color,
        ColorChange::CustomColor => {
            if custom_of(color.as_deref()).is_some() {
                return color;
            }
            let hue = match color.as_deref() {
                Some("gray") => 285,
                c => c.and_then(hue_of).unwrap_or(200),
            };
            Some(custom_color(hue, false))
        }
        ColorChange::Hue { hue } => {
            let soft = custom_of(color.as_deref()).is_some_and(|c| c.soft);
            Some(custom_color(hue, soft))
        }
        ColorChange::Soft { soft } => {
            let hue = custom_of(color.as_deref()).map_or(200, |c| c.hue);
            Some(custom_color(hue, soft))
        }
    }
}

/// `colors.ts` `PALETTE`: name, hue, soft (gray left out: it reads as no colour).
pub(super) const PALETTE: [(&str, i64, bool); 21] = [
    ("red", 25, false),
    ("orange", 50, false),
    ("amber", 75, false),
    ("yellow", 100, false),
    ("lime", 125, false),
    ("green", 145, false),
    ("emerald", 165, false),
    ("teal", 185, false),
    ("cyan", 210, false),
    ("sky", 235, false),
    ("blue", 255, false),
    ("indigo", 275, false),
    ("violet", 290, false),
    ("purple", 305, false),
    ("magenta", 330, false),
    ("pink", 350, false),
    ("rose", 5, false),
    ("sand", 75, true),
    ("sage", 145, true),
    ("slate", 235, true),
    ("mauve", 320, true),
];

/// The swatches in the picker's order (`colors.ts` `PALETTE`, gray last).
pub const SWATCHES: [&str; 22] = [
    "red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky", "blue",
    "indigo", "violet", "purple", "magenta", "pink", "rose", "sand", "sage", "slate", "mauve",
    "gray",
];

/// `customColor`: a hue (snapped to steps of 5, within a turn) as stored.
fn custom_color(hue: i64, soft: bool) -> String {
    let h = (((hue + 2).div_euclid(5)) * 5).rem_euclid(360);
    if soft {
        format!("hue:{h}:soft")
    } else {
        format!("hue:{h}")
    }
}

/// A stored custom colour (`hue:…`): its hue and strength.
fn custom_of(color: Option<&str>) -> Option<CustomHue> {
    let c = color?;
    if !c.starts_with("hue:") {
        return None;
    }
    Some(CustomHue {
        hue: hue_of(c)?,
        soft: c.ends_with(":soft"),
    })
}

/// `parseColor`'s hue of a stored colour (none for gray, none or one this version doesn't know).
pub(super) fn hue_of(color: &str) -> Option<i64> {
    if let Some(&(_, hue, _)) = PALETTE.iter().find(|c| c.0 == color) {
        return Some(hue);
    }
    let rest = color.strip_prefix("hue:")?;
    let digits = rest.strip_suffix(":soft").unwrap_or(rest);
    if digits.is_empty() || digits.len() > 3 || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let h: i64 = digits.parse().ok()?;
    // `snap`: steps of 5, within a turn.
    Some((((h + 2) / 5) * 5).rem_euclid(360))
}

#[cfg(test)]
mod tests {
    use super::{ColorChange, ColorInput, CustomHue, apply, hue_of, panel, picker};

    fn pick(color: Option<&str>, change: ColorChange) -> Option<String> {
        apply(color.map(str::to_owned), change)
    }

    #[test]
    fn the_panel_shows_what_is_picked() {
        let p = panel(Some("teal"));
        assert!(!p.none);
        assert_eq!(p.swatches.len(), 22);
        assert_eq!(
            p.swatches
                .iter()
                .filter(|s| s.on)
                .map(|s| s.color.as_str())
                .collect::<Vec<_>>(),
            ["teal"]
        );
        assert_eq!(p.custom, None);
        assert!(panel(None).none);
        let custom = panel(Some("hue:200:soft"));
        assert!(custom.swatches.iter().all(|s| !s.on));
        assert_eq!(
            custom.custom,
            Some(CustomHue {
                hue: 200,
                soft: true
            })
        );
    }

    #[test]
    fn custom_starts_from_the_colours_hue_and_keeps_its_strength() {
        assert_eq!(
            pick(Some("blue"), ColorChange::CustomColor).as_deref(),
            Some("hue:255")
        );
        assert_eq!(
            pick(Some("gray"), ColorChange::CustomColor).as_deref(),
            Some("hue:285")
        );
        assert_eq!(
            pick(None, ColorChange::CustomColor).as_deref(),
            Some("hue:200")
        );
        assert_eq!(
            pick(Some("hue:40:soft"), ColorChange::CustomColor).as_deref(),
            Some("hue:40:soft")
        );
        assert_eq!(
            pick(Some("hue:40:soft"), ColorChange::Hue { hue: 92 }).as_deref(),
            Some("hue:90:soft")
        );
        assert_eq!(
            pick(Some("hue:40"), ColorChange::Hue { hue: 358 }).as_deref(),
            Some("hue:0")
        );
        assert_eq!(
            pick(Some("hue:40"), ColorChange::Soft { soft: true }).as_deref(),
            Some("hue:40:soft")
        );
        assert_eq!(
            pick(Some("hue:40:soft"), ColorChange::Soft { soft: false }).as_deref(),
            Some("hue:40")
        );
    }

    #[test]
    fn a_swatch_is_picked_and_an_unknown_one_refused() {
        let sage = ColorChange::Color {
            color: Some("sage".into()),
        };
        assert_eq!(pick(Some("hue:40"), sage).as_deref(), Some("sage"));
        let odd = ColorChange::Color {
            color: Some("chartreuse".into()),
        };
        assert_eq!(pick(Some("red"), odd).as_deref(), Some("red"));
        assert_eq!(pick(Some("red"), ColorChange::Color { color: None }), None);
    }

    #[test]
    fn the_picker_reads_and_writes_the_shells_json() {
        let input: ColorInput =
            serde_json::from_str(r#"{"color":"red","change":{"change":"customColor"}}"#).unwrap();
        let out = serde_json::to_value(picker(input)).unwrap();
        assert_eq!(out["color"], "hue:25");
        assert_eq!(
            out["panel"]["custom"],
            serde_json::json!({"hue":25,"soft":false})
        );
        assert_eq!(out["panel"]["none"], false);
        let bare: ColorInput = serde_json::from_str("{}").unwrap();
        assert!(picker(bare).panel.none);
    }

    #[test]
    fn a_hue_is_read_snapped() {
        assert_eq!(hue_of("hue:202:soft"), Some(200));
        assert_eq!(hue_of("hue:x"), None);
        assert_eq!(hue_of("gray"), None);
        assert_eq!(hue_of("sage"), Some(145));
    }
}
