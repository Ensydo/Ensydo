//! `repo/habits.ts` on `ensydo-kernel`'s `repo::habits`.

use ensydo_kernel::merge::Obj;
use ensydo_kernel::repo::{habits, routine_acts};
use wasm_bindgen::prelude::*;

use super::repo::{obj_in, obj_out, on, run};
use super::sync::{SyncEngineJs, records_from_js};
use crate::convert::json_in;

/// `createHabit(engine, values, listId = null)`
#[wasm_bindgen(js_name = "repo_habits__createHabit")]
pub fn create_habit(
    engine: &SyncEngineJs,
    values: &JsValue,
    list_id: Option<String>,
) -> Result<js_sys::Promise, JsValue> {
    let values = obj_in(values)?;
    Ok(run(engine, |e| async move {
        let id = habits::create_habit(&e, &values, list_id.as_deref())
            .await
            .map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `updateHabit(engine, id, changes, was?)`
#[wasm_bindgen(js_name = "repo_habits__updateHabit")]
pub fn update_habit(
    engine: &SyncEngineJs,
    id: String,
    changes: &JsValue,
    was: Option<String>,
) -> Result<js_sys::Promise, JsValue> {
    // `splitHabit` drops what's `undefined`, as `obj_in` does.
    let changes = obj_in(changes)?;
    Ok(run(engine, |e| async move {
        match was {
            Some(was) => habits::update_habit_typed(&e, &id, &changes, &was).await,
            None => habits::update_habit(&e, &id, &changes).await,
        }
        .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `setCheckin(engine, id, date, change)`
#[wasm_bindgen(js_name = "repo_habits__setCheckin")]
pub fn set_checkin(
    engine: &SyncEngineJs,
    id: String,
    date: String,
    change: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let change = obj_in(change)?;
    Ok(run(engine, |e| async move {
        habits::set_checkin(&e, &id, &date, &change)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `setHabitDay(engine, habit, date, change)`
#[wasm_bindgen(js_name = "repo_habits__setHabitDay")]
pub fn set_habit_day(
    engine: &SyncEngineJs,
    habit: &JsValue,
    date: String,
    change: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let habit = obj_in(habit)?;
    let change = obj_in(change)?;
    Ok(run(engine, |e| async move {
        habits::set_habit_day(&e, &habit, &date, &change)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `joinHabit(engine, id, on)`
#[wasm_bindgen(js_name = "repo_habits__joinHabit")]
pub fn join_habit(
    engine: &SyncEngineJs,
    id: String,
    on_: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let joined = json_in(on_)?;
    let now = crate::host::now();
    Ok(run(engine, |e| async move {
        habits::join_habit(&e, &id, joined, now)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    }))
}

/// `foldOldHabits(engine, records?)`
#[wasm_bindgen(js_name = "repo_habits__foldOldHabits")]
pub fn fold_old_habits(
    engine: &SyncEngineJs,
    records: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let records = records_from_js(records)?;
    Ok(run(engine, |e| async move {
        let wrote = habits::fold_old_habits(&e, records.as_deref())
            .await
            .map_err(on(&e))?;
        Ok(wrote.into())
    }))
}

/// `habitOf(engine, id)`
#[wasm_bindgen(js_name = "repo_habits__habitOf")]
pub fn habit_of(engine: &SyncEngineJs, id: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let h = habits::habit_of(&e, &id).await.map_err(on(&e))?;
        // (JSON.parse of the kernel's own JSON.)
        Ok(h.map_or(JsValue::NULL, |h| obj_out(h).unwrap_or(JsValue::NULL)))
    })
}

/// `checkInOnce(engine, id, date)`
#[wasm_bindgen(js_name = "repo_habits__checkInOnce")]
pub fn check_in_once(engine: &SyncEngineJs, id: String, date: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let did = habits::check_in_once(&e, &id, &date)
            .await
            .map_err(on(&e))?;
        Ok(did.into())
    })
}

/// `moveHabit(engine, id, listId, mode = 'together', place?, goingInto?)`
#[wasm_bindgen(js_name = "repo_habits__moveHabit")]
pub fn move_habit(
    engine: &SyncEngineJs,
    id: String,
    list_id: Option<String>,
    mode: Option<String>,
    place: &JsValue,
    going_into: Option<js_sys::Function>,
) -> Result<js_sys::Promise, JsValue> {
    let mode = mode.unwrap_or_else(|| "together".into());
    let place = if place.is_undefined() {
        Obj::new()
    } else {
        obj_in(place)?
    };
    let now = crate::host::now();
    Ok(run(engine, |e| async move {
        let to = routine_acts::Goes {
            list: list_id.as_deref(),
            mode: &mode,
            place: &place,
            made_for_one: true,
            // (One that throws: the list stays.)
            keep: &|list| {
                going_into.as_ref().is_some_and(|f| {
                    f.call1(&JsValue::UNDEFINED, &list.into())
                        .map_or(true, |v| v.is_truthy())
                })
            },
        };
        let moved = routine_acts::move_routine(&e, &id, &to, now)
            .await
            .map_err(on(&e))?;
        Ok(moved.id.into())
    }))
}

/// `moveHabitToOwnList(engine, id, name, mode)`: `[listId, id]`
#[wasm_bindgen(js_name = "repo_habits__moveHabitToOwnList")]
pub fn move_habit_to_own_list(
    engine: &SyncEngineJs,
    id: String,
    name: String,
    mode: String,
) -> js_sys::Promise {
    let now = crate::host::now();
    run(engine, |e| async move {
        let (list, id) = routine_acts::move_to_own_list(&e, &id, &name, &mode, now)
            .await
            .map_err(on(&e))?;
        Ok(js_sys::Array::of2(&list.into(), &id.into()).into())
    })
}

/// `describeHabit(engine, id, text, was?)`
#[wasm_bindgen(js_name = "repo_habits__describeHabit")]
pub fn describe_habit(
    engine: &SyncEngineJs,
    id: String,
    text: String,
    was: Option<String>,
) -> js_sys::Promise {
    run(engine, |e| async move {
        routine_acts::describe_routine(&e, &id, &text, was.as_deref())
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `createHabitCategory(engine, values)`
#[wasm_bindgen(js_name = "repo_habits__createHabitCategory")]
pub fn create_habit_category(
    engine: &SyncEngineJs,
    values: &JsValue,
) -> Result<js_sys::Promise, JsValue> {
    let values = obj_in(values)?;
    Ok(run(engine, |e| async move {
        let id = habits::create_habit_category(&e, &values)
            .await
            .map_err(on(&e))?;
        Ok(id.into())
    }))
}

/// `addHabitCategory(engine, name)`: its ID.
#[wasm_bindgen(js_name = "repo_habits__addHabitCategory")]
pub fn add_habit_category(engine: &SyncEngineJs, name: String) -> js_sys::Promise {
    run(engine, |e| async move {
        let id = routine_acts::add_category(&e, &name)
            .await
            .map_err(on(&e))?;
        Ok(id.into())
    })
}

/// `renameHabitCategory(engine, id, name)`
#[wasm_bindgen(js_name = "repo_habits__renameHabitCategory")]
pub fn rename_habit_category(engine: &SyncEngineJs, id: String, name: String) -> js_sys::Promise {
    run(engine, |e| async move {
        routine_acts::rename_category(&e, &id, &name)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `placeHabitCategory(engine, shown, id, to)`
#[wasm_bindgen(js_name = "repo_habits__placeHabitCategory")]
pub fn place_habit_category(
    engine: &SyncEngineJs,
    shown: Vec<String>,
    id: String,
    to: f64,
) -> js_sys::Promise {
    run(engine, move |e| async move {
        routine_acts::place_category(&e, &shown, &id, to)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}

/// `setHabitCategoryGone(engine, id, gone, now = Date.now())`
#[wasm_bindgen(js_name = "repo_habits__setHabitCategoryGone")]
pub fn set_habit_category_gone(
    engine: &SyncEngineJs,
    id: String,
    gone: bool,
    now: Option<f64>,
) -> js_sys::Promise {
    let at = gone.then(|| now.unwrap_or_else(crate::host::now));
    run(engine, move |e| async move {
        routine_acts::category_gone(&e, &id, at)
            .await
            .map_err(on(&e))?;
        Ok(JsValue::UNDEFINED)
    })
}
