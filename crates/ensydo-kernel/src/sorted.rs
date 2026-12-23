//! Collecting into a `BTreeSet` or `BTreeMap`, and sorting, without a compiled sort for each place.
//!
//! `collect()` sorts the items first and builds the tree from them, and that sort is compiled
//! again for every iterator it's called on: about 4 KB of WASM each, which every start of the web
//! app loads. These put the items in one by one, which all callers with the same types share. The
//! result is the same, a later entry for a key replacing the earlier one's value.

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet};

/// [`collect`](Iterator::collect) for sorted sets and maps, small in the WASM.
pub(crate) trait CollectSorted: Iterator + Sized {
    /// The items as a set.
    fn collect_set(self) -> BTreeSet<Self::Item>
    where
        Self::Item: Ord,
    {
        let mut set = BTreeSet::new();
        for item in self {
            set.insert(item);
        }
        set
    }

    /// The pairs as a map; of two with the same key, the later one's value stays.
    fn collect_map<K: Ord, V>(self) -> BTreeMap<K, V>
    where
        Self: Iterator<Item = (K, V)>,
    {
        let mut map = BTreeMap::new();
        for (key, value) in self {
            map.insert(key, value);
        }
        map
    }
}

impl<I: Iterator> CollectSorted for I {}

/// [`sort_by`](slice::sort_by) (stable) for short lists off the hot paths: it sorts positions,
/// with one compiled sort for all of them (`sort_by` brings about 5 KB for each comparison), and
/// then puts the items in their order.
pub(crate) fn sort_shared<T>(items: &mut Vec<T>, compare: impl Fn(&T, &T) -> Ordering) {
    // (Most lists are in order already, or hold one item: nothing to set aside for those.)
    if items.is_sorted_by(|a, b| compare(a, b) != Ordering::Greater) {
        return;
    }
    let order = order_of(items.len(), &|a, b| match (items.get(a), items.get(b)) {
        (Some(a), Some(b)) => compare(a, b),
        _ => Ordering::Equal,
    });
    let mut from: Vec<Option<T>> = Vec::with_capacity(items.len());
    for item in items.drain(..) {
        from.push(Some(item));
    }
    for at in order {
        if let Some(item) = from.get_mut(at).and_then(Option::take) {
            items.push(item);
        }
    }
}

/// The positions `0..len` in the order `compare` gives them.
fn order_of(len: usize, compare: &dyn Fn(usize, usize) -> Ordering) -> Vec<usize> {
    let mut order: Vec<usize> = (0..len).collect();
    order.sort_by(|&a, &b| compare(a, b));
    order
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collects_what_collect_does() {
        let pairs = [("b", 1), ("a", 2), ("b", 3)];
        let map: BTreeMap<_, _> = pairs.into_iter().collect();
        assert_eq!(pairs.into_iter().collect_map(), map);
        assert_eq!(map["b"], 3);
        let set: BTreeSet<_> = pairs.iter().map(|p| p.0).collect();
        assert_eq!(pairs.iter().map(|p| p.0).collect_set(), set);
    }

    #[test]
    fn sorts_as_sort_by_does() {
        let mut items: Vec<(usize, usize)> = (0..200).map(|i| (i * 37 % 11, i)).collect();
        let mut expected = items.clone();
        expected.sort_by_key(|x| x.0);
        sort_shared(&mut items, |a, b| a.0.cmp(&b.0));
        assert_eq!(items, expected);
        // Once more, already in order: equal ones keep their places.
        sort_shared(&mut items, |a, b| a.0.cmp(&b.0));
        assert_eq!(items, expected);
    }
}
