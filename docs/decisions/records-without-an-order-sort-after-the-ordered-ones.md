# Records without an order sort after the ordered ones

Every comparator a sort uses, in `packages/core` and in the Rust kernel and core, is a total
order, also over records an old or broken client wrote (MrTKMV6A).

- **Text fields** (`order`, `id`, `pinnedAt`, `touched`, a due date's `date`, the dates the view
  sorts by): strings by UTF-16 code units, then everything that isn't a string (left out, `null`,
  a number), all tied, and the next key (usually the ID) breaks the tie. `order.ts` `cmpText` and
  `ensydo-kernel` `js::cmp_text`. **Why:** `a < b ? -1 : a > b ? 1 : 0` gives 0 for a string
  against `undefined`, which isn't an order: JS's sort then returns an order that depends on the
  engine and where each record started, and Rust's sort may panic ("does not correctly implement
  a total order"), which took down the kernel's view build and with it the native and the Rust
  web app. Where all the fields are strings, the order is what it was.
- **Numbers** (priorities, times): by value, NaN after every number (`js::cmp_num`). A priority
  that isn't a number counts as 0; a history event without a time is the oldest. **Why:** the
  same panic, from `partial_cmp(..).unwrap_or(Equal)`. TS's `b.priority - a.priority` stays: its
  priorities are numbers by the time it sorts.
- **TS changed with Rust,** for the text fields. **Why:** the Rust kernel must give the TS's
  result, and the TS's result for such records wasn't defined; the core's tests run on both
  (the shim), so both now follow one rule.
