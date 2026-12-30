//! Where a new routine goes that + was let go of among the routines on screen: next to one of
//! them, or into a category shown without any. Both apps ask here, so the same drop writes the
//! same record.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::order::order_between;

/// Where + was let go.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Spot {
    /// Right before or after a routine.
    Beside {
        /// That routine.
        routine: String,
        /// Before it, else after it.
        before: bool,
        /// Shown among one category's routines, whoever's they are (empty: among those of none,
        /// or on Today, which shows every list's in one row): the new one is the user's own, in
        /// that category. None: in a list, whose the new one is too.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        category: Option<String>,
    },
    /// In a category, after its routines.
    In {
        /// That category.
        category: String,
    },
}

/// A new routine's place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    /// The list it goes into; none: the user's own.
    pub list_id: Option<String>,
    /// Its category (only the user's own have one).
    pub category: Option<String>,
    /// Its order key.
    pub order: String,
}

fn text<'a>(h: &'a Map<String, Value>, k: &str) -> Option<&'a str> {
    h.get(k).and_then(Value::as_str).filter(|s| !s.is_empty())
}

/// The place `spot` stands for among `habits` (the view's, in its order); none when its routine
/// is gone: then the new one goes to the end, as from a tap on +. `lists`: those a new routine can
/// go into; next to one in another list (archived, made for a routine, someone else's) it's the
/// user's own.
///
/// Its order is between the two that stand there in the whole view, whatever their list or
/// category: a group on screen can mix them, and one that a filter hides changes nothing.
#[must_use]
pub fn place_at(habits: &[Map<String, Value>], lists: &[String], spot: &Spot) -> Option<Place> {
    let (list, category, next) = match spot {
        Spot::In { category } => {
            let last = habits
                .iter()
                .rposition(|h| text(h, "category") == Some(category));
            (
                None,
                Some(category.as_str()),
                last.map_or(habits.len(), |i| i + 1),
            )
        }
        Spot::Beside {
            routine,
            before,
            category,
        } => {
            let at = habits.iter().position(|h| text(h, "id") == Some(routine))?;
            let by = habits.get(at)?;
            let list =
                text(by, "listId").filter(|l| category.is_none() && lists.iter().any(|x| x == l));
            let category = match category {
                Some(c) => Some(c.as_str()).filter(|c| !c.is_empty()),
                None => text(by, "category").filter(|_| list.is_none()),
            };
            (list, category, if *before { at } else { at + 1 })
        }
    };
    let order = |i: Option<usize>| i.and_then(|i| habits.get(i)).and_then(|h| text(h, "order"));
    Some(Place {
        list_id: list.map(str::to_owned),
        category: category.map(str::to_owned),
        order: order_between(order(next.checked_sub(1)), order(Some(next))).ok()?,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    /// The view's habits: id, list, category, order.
    fn habits() -> Vec<Map<String, Value>> {
        [
            json!({ "id": "a", "listId": null, "category": "fit", "order": "a0" }),
            json!({ "id": "s", "listId": "home", "category": null, "order": "a1" }),
            json!({ "id": "n", "listId": null, "category": null, "order": "a2" }),
            json!({ "id": "f", "listId": "home", "category": "fit", "order": "a3" }),
            json!({ "id": "o", "listId": "old", "category": null, "order": "a4" }),
            json!({ "id": "w", "listId": "bobs", "category": "fit", "order": "a5", "watching": true }),
            json!({ "id": "z", "listId": null, "category": "calm", "order": "a6" }),
        ]
        .into_iter()
        .map(|h| h.as_object().cloned().unwrap())
        .collect()
    }

    fn at(spot: Value) -> Option<Place> {
        let spot = serde_json::from_value(spot).unwrap();
        place_at(&habits(), &["home".into()], &spot)
    }

    /// Shown in a list, or grouped by list.
    fn beside(routine: &str, before: bool) -> Option<Place> {
        at(json!({ "routine": routine, "before": before }))
    }

    /// Shown among `category`'s.
    fn among(category: &str, routine: &str, before: bool) -> Option<Place> {
        at(json!({ "routine": routine, "before": before, "category": category }))
    }

    fn place(list: Option<&str>, category: Option<&str>, order: &str) -> Option<Place> {
        Some(Place {
            list_id: list.map(str::to_owned),
            category: category.map(str::to_owned),
            order: order.to_owned(),
        })
    }

    #[test]
    fn next_to_a_routine_is_in_its_list_right_there() {
        assert_eq!(beside("s", true), place(Some("home"), None, "a0V"));
        assert_eq!(beside("s", false), place(Some("home"), None, "a1V"));
        // A list's routine is in the user's category too; the new one goes by its list.
        assert_eq!(beside("f", true), place(Some("home"), None, "a2V"));
        // Only me: the user's own, whatever stands between them.
        assert_eq!(beside("a", true), place(None, Some("fit"), "Zz"));
        assert_eq!(beside("n", false), place(None, None, "a2V"));
        assert_eq!(beside("z", false), place(None, Some("calm"), "a7"));
    }

    #[test]
    fn among_a_categorys_it_is_the_users_own_in_that_category() {
        assert_eq!(among("fit", "a", false), place(None, Some("fit"), "a0V"));
        assert_eq!(among("fit", "f", true), place(None, Some("fit"), "a2V"));
        // One the user only watches stands there as well.
        assert_eq!(among("fit", "w", true), place(None, Some("fit"), "a4V"));
        assert_eq!(among("fit", "w", false), place(None, Some("fit"), "a5V"));
        // No category, or Today: a shared list's routine doesn't share the new one.
        assert_eq!(among("", "s", true), place(None, None, "a0V"));
        assert_eq!(among("", "a", false), place(None, None, "a0V"));
    }

    #[test]
    fn next_to_one_in_a_list_that_takes_none_it_is_the_users_own() {
        assert_eq!(beside("o", true), place(None, None, "a3V"));
    }

    #[test]
    fn in_a_category_it_is_the_last() {
        let last = |c: &str| at(json!({ "category": c }));
        assert_eq!(last("fit"), place(None, Some("fit"), "a5V"));
        assert_eq!(last("calm"), place(None, Some("calm"), "a7"));
        // One without any: after them all.
        assert_eq!(last("new"), place(None, Some("new"), "a7"));
    }

    #[test]
    fn a_routine_that_is_gone_has_no_place() {
        assert_eq!(beside("gone", true), None);
    }

    #[test]
    fn two_with_the_same_order_still_take_one_after_the_first() {
        let mut two = habits();
        two[1].insert("order".into(), "a0".into());
        let spot = serde_json::from_value(json!({ "routine": "a", "before": false })).unwrap();
        let at = place_at(&two, &[], &spot).unwrap();
        assert!(at.order.as_str() > "a0");
    }
}
