//! Where a new routine goes that + was let go of among the routines on screen: next to one of
//! them, or into a category shown without any. Both apps ask here, so the same drop writes the
//! same record.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::js::truthy;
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
        /// On Today, which shows every list's routines in one row and doesn't say whose place it
        /// is: the new one is the user's own, without a category, and only stands there.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        today: bool,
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
/// is gone, or only watched: then the new one goes to the end, as from a tap on +.
///
/// The neighbour is the next one of the same list or category even when a filter hides it, so
/// the new routine is right next to the one it was let go by.
#[must_use]
pub fn place_at(habits: &[Map<String, Value>], spot: &Spot) -> Option<Place> {
    let mut own = habits.iter().filter(|h| !truthy(h.get("watching")));
    let (list, category, before, after) = match spot {
        Spot::In { category } => {
            let last =
                own.rfind(|h| text(h, "listId").is_none() && text(h, "category") == Some(category));
            (None, Some(category.as_str()), last, None)
        }
        Spot::Beside {
            routine,
            before,
            today,
        } => {
            let by = own.clone().find(|h| text(h, "id") == Some(routine))?;
            let list = text(by, "listId").filter(|_| !today);
            let category = text(by, "category").filter(|_| !today && list.is_none());
            let mut group = own.filter(|h| {
                *today
                    || match list {
                        Some(l) => text(h, "listId") == Some(l),
                        None => text(h, "listId").is_none() && text(h, "category") == category,
                    }
            });
            let mut last = None;
            let next = loop {
                match group.next() {
                    Some(h) if text(h, "id") == Some(routine) => break group.next(),
                    Some(h) => last = Some(h),
                    None => break None,
                }
            };
            if *before {
                (list, category, last, Some(by))
            } else {
                (list, category, Some(by), next)
            }
        }
    };
    let order =
        |h: Option<&'_ Map<String, Value>>| h.and_then(|h| text(h, "order")).map(str::to_owned);
    Some(Place {
        list_id: list.map(str::to_owned),
        category: category.map(str::to_owned),
        order: order_between(order(before).as_deref(), order(after).as_deref()).ok()?,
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
            json!({ "id": "b", "listId": null, "category": "fit", "order": "a3" }),
            json!({ "id": "t", "listId": "home", "category": null, "order": "a4" }),
            json!({ "id": "w", "listId": null, "category": "fit", "order": "a5", "watching": true }),
        ]
        .into_iter()
        .map(|h| h.as_object().cloned().unwrap())
        .collect()
    }

    fn beside(routine: &str, before: bool, today: bool) -> Option<Place> {
        let spot = Spot::Beside {
            routine: routine.into(),
            before,
            today,
        };
        place_at(&habits(), &spot)
    }

    fn place(list: Option<&str>, category: Option<&str>, order: &str) -> Option<Place> {
        Some(Place {
            list_id: list.map(str::to_owned),
            category: category.map(str::to_owned),
            order: order.to_owned(),
        })
    }

    #[test]
    fn next_to_a_routine_is_in_its_category_or_list() {
        assert_eq!(beside("b", true, false), place(None, Some("fit"), "a1"));
        assert_eq!(beside("a", true, false), place(None, Some("fit"), "Zz"));
        assert_eq!(beside("s", false, false), place(Some("home"), None, "a2"));
        assert_eq!(beside("n", false, false), place(None, None, "a3"));
        // After the category's last: one the user only watches isn't among them.
        assert_eq!(beside("b", false, false), place(None, Some("fit"), "a4"));
    }

    #[test]
    fn on_today_it_is_the_users_own_between_the_two_it_was_let_go_at() {
        assert_eq!(beside("s", true, true), place(None, None, "a0V"));
        assert_eq!(beside("s", false, true), place(None, None, "a1V"));
        assert_eq!(beside("t", false, true), place(None, None, "a5"));
    }

    #[test]
    fn in_a_category_it_is_the_last() {
        let at = |c: &str| place_at(&habits(), &Spot::In { category: c.into() });
        assert_eq!(at("fit"), place(None, Some("fit"), "a4"));
        assert_eq!(at("new"), place(None, Some("new"), "a0"));
    }

    #[test]
    fn a_routine_that_is_gone_or_only_watched_has_no_place() {
        assert_eq!(beside("gone", true, false), None);
        assert_eq!(beside("w", true, false), None);
    }

    #[test]
    fn two_with_the_same_order_still_take_one_after_the_first() {
        let mut two = habits();
        two[3].insert("order".into(), "a0".into());
        let at = place_at(
            &two,
            &Spot::Beside {
                routine: "a".into(),
                before: false,
                today: false,
            },
        )
        .unwrap();
        assert!(at.order.as_str() > "a0");
    }

    #[test]
    fn a_spot_is_read_as_the_apps_send_it() {
        let read = |v: Value| serde_json::from_value::<Spot>(v).unwrap();
        assert_eq!(
            read(json!({ "routine": "a", "before": true })),
            Spot::Beside {
                routine: "a".into(),
                before: true,
                today: false
            }
        );
        assert_eq!(
            read(json!({ "category": "fit" })),
            Spot::In {
                category: "fit".into()
            }
        );
    }
}
