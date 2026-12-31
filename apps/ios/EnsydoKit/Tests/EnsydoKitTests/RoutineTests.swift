import Foundation
import Testing

@testable import EnsydoKit

/// Routines against the real core: made in the editor, checked off, skipped, counted, archived.
extension SessionTests {
  private func made(
    _ s: Session, _ name: String, _ changes: [RoutineEditor.Change] = []
  ) async throws -> String {
    let editor = RoutineEditor(s)
    editor.start()
    editor.name = name
    for change in changes { editor.change(change) }
    return try #require(await editor.save())
  }

  // @feature:habits.check-in
  @Test func aRoutineIsMadeCheckedOffAndTakenBack() async throws {
    let s = try await started()
    let id = try await made(s, "Read", [.icon(.lucide("book-open")), .color("orange")])
    let row = try #require(
      try await screen(s, .today, as: Today.self) { !$0.routines.isEmpty }.routines.first)
    #expect(row.name == "Read")
    #expect(ListIcon(stored: row.icon) == .lucide("book-open"))
    #expect(row.color == "orange")
    #expect(!row.done)

    s.tap(routine: id, on: "2026-11-10", .ring)
    let page = try await screen(s, .routines(), as: RoutinesPage.self) {
      $0.groups.first?.routines.first?.done == true
    }
    #expect(page.days.last?.today == true)
    #expect(page.groups.first?.routines.first?.stats.streak == 1)
    #expect(page.groups.first?.routines.first?.recent?.last?.state == "done")
    #expect(page.groups.first?.routines.first?.often.say == "daily")

    // A tap on the ring again takes it back; the day can be skipped.
    s.tap(routine: id, on: "2026-11-10", .ring)
    s.tap(routine: id, on: "2026-11-10", .skip)
    let details = try await screen(s, .routine(id), as: RoutineDetails.self) { $0.skipped }
    #expect(!details.card.done)
    #expect(details.year.count % 7 == 0)
    #expect(s.problem == nil)
  }

  // @feature:calendar.routine-rings
  @Test func aDaysRoutinesAreARing() async throws {
    let s = try await started()
    _ = try await made(s, "Read", [.icon(.lucide("book-open")), .color("orange")])
    _ = try await made(s, "Stretch")
    let page = try await screen(
      s, .page(.calendarDays(from: "2026-11-10", count: 2)), as: CalendarDays.self
    ) { $0.routines.count == 2 }
    let today = page.days[0]
    #expect(today.ring?.done == 0 && today.ring?.count == 2)
    #expect(page.days[1].ring == nil)
    let read = try #require(page.routines.first { $0.name == "Read" })
    #expect(read.color == "orange" && !read.chore)

    s.tap(read, on: today)
    let done = try await screen(
      s, .page(.calendarDays(from: "2026-11-10", count: 2)), as: CalendarDays.self
    ) { $0.days[0].ring?.done == 1 }
    let at = try #require(done.routines.firstIndex(of: read))
    #expect(done.days[0].ring?.states[at] == "done")
    #expect(s.problem == nil)
  }

  // @feature:habits.in-list
  @Test func aListsRoutinesComeWithIt() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    let id = try await made(s, "Water the plants", [.list(home)])
    let page = try await screen(s, .list(home), as: ListScreen.self) { !$0.routines.isEmpty }
    #expect(page.routines.map(\.name) == ["Water the plants"])
    #expect(page.today == "2026-11-10")
    s.tap(routine: id, on: page.today, .ring)
    _ = try await screen(s, .list(home), as: ListScreen.self) { $0.routines.first?.done == true }
    #expect(s.problem == nil)
  }

  // @feature:habits.move
  @Test func aRoutineMovesIntoAList() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    let id = try await made(s, "Water the plants")
    s.tap(routine: id, on: "2026-11-10", .ring)
    _ = try await screen(s, .routine(id), as: RoutineDetails.self) { $0.card.done }
    let still = try await screen(s, .routineMove(id, nil), as: RoutineMove.self) {
      !$0.lists.isEmpty
    }
    #expect(still.action == .none)
    #expect(!still.modeShown)
    #expect(!still.onlyMe)

    let pick = RoutineMove.Pick(list: home, mode: .each)
    let picked = try await screen(s, .routineMove(id, pick), as: RoutineMove.self)
    #expect(picked.action == .moveTo("Home"))
    #expect(picked.lists.first { $0.id == home }?.picked == true)
    #expect(picked.modeShown)
    s.moveRoutine(id, picked.pick)
    await until { s.undoable != nil }
    #expect(s.undoable?.kind == "routineMoved")
    #expect(s.undoable?.name == "Water the plants")
    #expect(s.undoable?.list == "Home")
    #expect(s.undoable?.canUndo == false)

    // Its check-in came along, and there's one of it.
    let page = try await screen(s, .list(home), as: ListScreen.self) { !$0.routines.isEmpty }
    let moved = try #require(page.routines.first)
    #expect(moved.done)
    let all = try await screen(s, .routines(), as: RoutinesPage.self) { !$0.groups.isEmpty }
    #expect(all.groups.flatMap(\.routines).count == 1)

    // There, only whose check-ins count changes: nothing is said about that.
    s.undoable = nil
    let together = RoutineMove.Pick(list: home, mode: .together)
    let mode = try await screen(s, .routineMove(moved.id, together), as: RoutineMove.self)
    #expect(mode.action == .save)
    s.moveRoutine(moved.id, together)
    let after = try await screen(s, .routineMove(moved.id, nil), as: RoutineMove.self) {
      $0.pick.mode == .together
    }
    #expect(after.action == .none)
    #expect(s.undoable == nil)
    #expect(s.problem == nil)
  }

  // @feature:habits.categories
  @Test func categoriesAreNamedMovedAndDeleted() async throws {
    let s = try await started()
    let id = try await made(s, "Read")
    func groups(_ is: ([RoutinesPage.Group]) -> Bool) async throws -> [RoutinesPage.Group] {
      try await screen(s, .routines(), as: RoutinesPage.self) { `is`($0.groups) }.groups
        .filter { $0.kind.type == "category" }
    }
    s.change(.add("Health"))
    _ = try await groups { $0.contains { $0.kind.name == "Health" } }
    s.change(.add("Home"))
    let two = try await groups { $0.contains { $0.kind.name == "Home" } }
    #expect(two.map(\.kind.name) == ["Health", "Home"])
    #expect(two.map(\.kind.up) == [false, true] && two.map(\.kind.down) == [true, false])
    let home = try #require(two.last?.kind.id)

    s.file(routine: id, in: home)
    let filed = try await screen(s, .routine(id), as: RoutineDetails.self) { $0.category != nil }
    #expect(filed.category == home)
    #expect(filed.fileIn?.map(\.name) == ["Health", "Home"])
    #expect(!filed.canLeave)

    // Where it can be dragged: to the others, and out of its own, above the first while that's empty.
    let page = try await screen(s, .routines(), as: RoutinesPage.self) {
      $0.groups.contains { $0.key == home && !$0.routines.isEmpty }
    }
    let read = try #require(page.groups.first { $0.key == home }?.routines.first)
    #expect(page.filings(of: read).map(\.name) == [nil, "Health"])
    #expect(page.filings(of: read).map(\.category) == [nil, two.first?.kind.id])
    #expect(page.noneAbove(for: read) == two.first?.key)

    // As one run: Health's heading, Home's and its routine.
    let health = try #require(two.first?.kind.id)
    let lines = page.lines
    #expect(lines.map(\.part) == [health, home, home])
    #expect(lines.map(\.count) == [0, 1, 1])
    // Under Health's heading, also right above Home's, it's in Health; above Health in none.
    let (card, way, now) = try #require(page.filing(2, before: 1, of: lines))
    #expect(card.id == id && way.category == health)
    #expect(now.map(\.id) == ["head:\(health)", "\(health)/\(id)", "head:\(home)"])
    let (_, out, above) = try #require(page.filing(2, before: 0, of: lines))
    #expect(out.category == nil)
    #expect(above.map(\.id) == ["/\(id)", "head:\(health)", "head:\(home)"])
    // It stays in its own, and a heading isn't moved.
    #expect(page.filing(2, before: 2, of: lines) == nil && page.filing(2, before: 3, of: lines) == nil)
    #expect(page.filing(0, before: 3, of: lines) == nil)
    // What the page shows has the row under it too. A refused one is where it was let go, until the
    // page takes it back.
    let shown = lines + [.end]
    #expect(page.letGo(2, before: 1, of: shown).0?.1.category == health)
    #expect(page.letGo(2, before: 1, of: shown).1 == now + [.end])
    for (from, to, order) in [(2, 4, [0, 1, 3, 2]), (0, 3, [1, 2, 0, 3]), (3, 0, [3, 0, 1, 2])] {
      let (way, stays) = page.letGo(from, before: to, of: shown)
      #expect(way == nil)
      #expect(stays == order.map { shown[$0] })
    }
    #expect(page.letGo(4, before: 0, of: shown).1 == shown)

    // The plus: into the empty one, before Home's and after it; above every heading as if tapped.
    #expect(page.adding(before: 0, of: lines) == nil)
    #expect(page.adding(before: 1, of: lines) == .into(category: health))
    #expect(page.adding(before: 2, of: lines) == .beside(id, before: true, category: home))
    #expect(page.adding(before: 3, of: lines) == .beside(id, before: false, category: home))

    s.change(.move(home, up: true))
    s.change(.rename(home, to: "House"))
    let moved = try await groups { $0.contains { $0.kind.name == "House" } }
    #expect(moved.map(\.kind.name) == ["House", "Health"])
    #expect(moved.first?.routines.map(\.name) == ["Read"])
    #expect(s.undoable == nil)

    // Its routine stays, and the Undo puts it back.
    s.change(.delete(home))
    await until { s.undoable != nil }
    let deleted = try #require(s.undoable)
    #expect(deleted.kind == "categoryDeleted" && deleted.canUndo)
    let left = try await screen(s, .routines(), as: RoutinesPage.self) {
      !$0.groups.contains { $0.kind.name == "House" }
    }
    #expect(left.groups.flatMap(\.routines).map(\.name) == ["Read"])
    s.undo(deleted)
    let back = try await groups { $0.contains { $0.kind.name == "House" } }
    #expect(back.first { $0.kind.name == "House" }?.routines.map(\.name) == ["Read"])
    #expect(s.problem == nil)
  }

  // @feature:habits.past-days
  @Test func aDayOfTheMonthIsCheckedOff() async throws {
    let s = try await started()
    let id = try await made(s, "Read")
    let month = try await screen(s, .routineMonth(id, nil), as: RoutineMonth.self)
    #expect(month.month == "2026-11")
    #expect(month.next == nil)
    #expect(month.weekdays.first == 1)
    #expect(month.days.first { $0.today == true }?.date == "2026-11-10")
    #expect(month.days.first { $0.date == "2026-11-09" }?.tap == .cycle)
    s.tap(routine: id, on: "2026-11-09", .day)
    let after = try await screen(s, .routineMonth(id, nil), as: RoutineMonth.self) {
      $0.days.contains { $0.state == "done" }
    }
    #expect(after.days.first { $0.state == "done" }?.date == "2026-11-09")
    let before = try await screen(s, .routineMonth(id, month.prev), as: RoutineMonth.self)
    #expect(before.month == "2026-10")
    #expect(before.next == "2026-11")
  }

  // @feature:habits.goals
  @Test func anAmountIsAddedStepByStep() async throws {
    let s = try await started()
    let id = try await made(
      s, "Drink water", [.amountUnit("glasses"), .target(8), .color("sky")])
    s.tap(routine: id, on: "2026-11-10", .by(3))
    let key = ScreenKey.routineDay(id, "2026-11-10")
    let day = try await screen(s, key, as: RoutineDay.self) { $0.amount == 3 }
    #expect(day.need == 8)
    #expect(day.unit == "glasses")
    #expect(day.all)
    let row = try await screen(s, .today, as: Today.self) { !$0.routines.isEmpty }.routines[0]
    #expect(row.progress == .amount(3, of: 8, unit: "glasses"))
    s.tap(routine: id, on: "2026-11-10", .all)
    _ = try await screen(s, key, as: RoutineDay.self) { !$0.all }
    let details = try await screen(s, .routine(id), as: RoutineDetails.self) { $0.card.done }
    #expect(details.todayAmount == 8)
    s.tap(routine: id, on: "2026-11-10", .set(5))
    #expect(try await screen(s, key, as: RoutineDay.self) { $0.amount == 5 }.amount == 5)
  }

  // @feature:habits.slips
  @Test func aSlipIsAskedAboutFirstAndCanBeUndone() async throws {
    let s = try await started()
    let id = try await made(s, "No phone in bed", [.kind(.avoid)])
    s.tap(routine: id, on: "2026-11-10", .ring)
    await until { s.routineAsk != nil }
    #expect(s.routineAsk == RoutineAsk(id, "2026-11-10", .slip))
    s.routineAsk = nil
    s.tap(routine: id, on: "2026-11-10", .slip)
    await until { s.undoable != nil }
    let logged = try #require(s.undoable)
    #expect(logged.kind == "slipLogged")
    _ = try await screen(s, .routine(id), as: RoutineDetails.self) { $0.month.slips == 1 }
    s.undo(logged)
    let after = try await screen(s, .routine(id), as: RoutineDetails.self) { $0.month.slips == 0 }
    #expect(after.month.slips == 0)
    #expect(after.card.often.say == "never")
  }

  // @feature:habits.sidebar
  @Test func thePageShowsTheRoutinesChosen() async throws {
    let s = try await started()
    let run = try await made(s, "Run")
    _ = try await made(s, "Smoking", [.kind(.avoid)])
    s.change(.add("Health"))
    var switches = RoutineSwitches()
    func page(_ so: @escaping @Sendable (RoutinesPage) -> Bool) async throws -> RoutinesPage {
      try await screen(s, .routines(.table, switches), as: RoutinesPage.self, until: so)
    }
    func names(_ page: RoutinesPage) -> Set<String> {
      Set(page.groups.flatMap(\.routines).map(\.name))
    }
    func row(_ page: RoutinesPage, _ key: String) throws -> RoutineLayers.Row {
      let all = page.layers.kinds + page.layers.categories + page.layers.lists
      return try #require(all.first { $0.key == key }, "\(all.map(\.key))")
    }

    var now = try await page { $0.totalCount == 2 && $0.layers.kinds.count > 1 }
    #expect(now.shownCount == 2 && now.layers.hidden == 0 && !now.layers.todayOnly)
    let avoid = try row(now, "kind:avoid")
    #expect(avoid.mark == .kind(.avoid) && avoid.shown && !avoid.soloed)

    // A kind is this device's: off, on again.
    s.changeRoutines(avoid.toggle, &switches)
    #expect(switches.kindsHidden == ["avoid"])
    now = try await page { $0.shownCount == 1 }
    #expect(names(now) == ["Run"] && now.layers.hidden == 1)
    s.changeRoutines(try row(now, "kind:avoid").toggle, &switches)
    #expect(switches == RoutineSwitches())

    // Soloed, then no more; only this.
    s.changeRoutines(avoid.soloing, &switches)
    now = try await page { $0.shownCount == 1 }
    #expect(names(now) == ["Smoking"])
    #expect(try row(now, "kind:avoid").soloed)
    #expect(try !row(now, "kind:build").shown)
    // It stays through the app being closed.
    #expect(RoutineSwitches(stored: switches.stored) == switches)
    s.changeRoutines(try row(now, "kind:avoid").soloing, &switches)
    #expect(switches == RoutineSwitches())
    s.changeRoutines(try #require(avoid.only), &switches)
    now = try await page { $0.shownCount == 1 }
    #expect(names(now) == ["Smoking"])
    s.changeRoutines(now.layers.showAll, &switches)
    now = try await page { $0.shownCount == 2 }

    // A place is synced: hidden for a page without any switch of its own too.
    s.changeRoutines(try row(now, "mine").toggle, &switches)
    #expect(switches == RoutineSwitches())
    now = try await page { $0.allHidden }
    #expect(now.any && now.shownCount == 0 && now.totalCount == 2)
    s.changeRoutines(now.layers.showAll, &switches)
    now = try await page { $0.shownCount == 2 }
    s.changeRoutines(now.layers.hideAll, &switches)
    now = try await page { $0.allHidden }
    s.changeRoutines(now.layers.showAll, &switches)
    now = try await page { $0.shownCount == 2 }

    // Every weekday but this Tuesday: it isn't relevant today.
    let editor = RoutineEditor(s)
    editor.start(run)
    editor.change(.preset("weekdays"))
    editor.change(.day(2))
    #expect(await editor.save() != nil)
    switches.todayOnly = true
    now = try await page { $0.layers.todayOnly && $0.shownCount == 1 }
    #expect(names(now) == ["Smoking"])
    #expect(s.problem == nil)
  }

  @Test func theSwitchesTakeWhatATapChanges() throws {
    func act(_ text: String) throws -> RoutineLayers.Act {
      try JSONDecoder().decode(
        RoutineLayers.Act.self,
        from: Data(#"{"hidden":{"show":[],"hide":[]},\#(text)}"#.utf8))
    }
    var switches = RoutineSwitches()
    #expect(RoutineSwitches(stored: Data()) == switches)
    switches.apply(try act(#""solo":{"add":["mine","cat:a","kind:build","list:b"]}"#))
    // One more of a kind adds up, each once.
    switches.apply(try act(#""solo":{"add":["mine","people"],"remove":["list:b"]}"#))
    #expect(switches.solo == ["mine", "cat:a", "kind:build", "people"])
    switches.apply(try act(#""solo":{"clear":"place","add":["list:b"]}"#))
    #expect(switches.solo == ["cat:a", "kind:build", "list:b"])
    switches.apply(try act(#""solo":{"clear":"cat"}"#))
    switches.apply(try act(#""solo":{"clear":"kind"}"#))
    #expect(switches.solo == ["list:b"])
    switches.apply(try act(#""kindsHidden":{"add":["avoid"]}"#))
    switches.apply(try act(#""kindsHidden":{"set":["build","chore"],"remove":["chore"]}"#))
    #expect(switches.kindsHidden == ["build"])
    switches.apply(try act(#""solo":{"clear":"all"},"kindsHidden":{"set":[]}"#))
    #expect(switches == RoutineSwitches())
  }

  // @feature:habits.archive-delete
  @Test func aRoutineIsEditedArchivedAndDeleted() async throws {
    let s = try await started()
    let id = try await made(s, "Run")
    // Edit opens from its sheet, so it's read by then.
    _ = try await screen(s, .routine(id), as: RoutineDetails.self) { $0.card.name == "Run" }
    let editor = RoutineEditor(s)
    editor.start(id)
    #expect(editor.page?.creating == false)
    #expect(editor.name == "Run")
    editor.change(.preset("week-3"))
    editor.change(.addReminder("07:00"))
    editor.name = "Run in the park"
    editor.details = "Slowly"
    #expect(editor.page?.often.say == "timesWeek")
    #expect(editor.page?.draft.reminders == ["07:00"])
    #expect(await editor.save() == id)
    let details = try await screen(s, .routine(id), as: RoutineDetails.self) {
      $0.card.name == "Run in the park"
    }
    #expect(details.description == "Slowly")
    #expect(details.per == "week")

    s.archiveRoutine(id)
    let page = try await screen(s, .routines(), as: RoutinesPage.self) { !$0.archived.isEmpty }
    #expect(page.archived.map(\.id) == [id])
    let archived = try #require(s.undoable)
    #expect(archived.kind == "archived")
    #expect(archived.name == "Run in the park")
    s.undo(archived)
    _ = try await screen(s, .routines(), as: RoutinesPage.self) { $0.archived.isEmpty }
    s.deleteRoutine(id)
    await until { s.undoable?.kind == "trashed" }
    let gone = try await screen(s, .routines(), as: RoutinesPage.self) { !$0.any }
    #expect(!gone.any)
    s.undo(try #require(s.undoable))
    #expect(try await screen(s, .routines(), as: RoutinesPage.self) { $0.any }.any)
  }

  @Test func anEditorKeepsWhatChangedElsewhereWhileItWasOpen() async throws {
    let s = try await started()
    let id = try await made(s, "Run", [.color("orange")])
    _ = try await screen(s, .routine(id), as: RoutineDetails.self) { $0.card.name == "Run" }
    let open = RoutineEditor(s)
    open.start(id)
    // Another device's save.
    let other = RoutineEditor(s)
    other.start(id)
    other.change(.color("sky"))
    other.change(.addReminder("07:00"))
    other.details = "Slowly"
    #expect(await other.save() == id)
    _ = try await screen(s, .routine(id), as: RoutineDetails.self) { $0.description == "Slowly" }

    // The draft goes through the core and back before it's saved.
    open.change(.preset("week-3"))
    open.name = "Run in the park"
    #expect(await open.save() == id)
    let details = try await screen(s, .routine(id), as: RoutineDetails.self) {
      $0.card.name == "Run in the park"
    }
    #expect(details.per == "week")
    #expect(details.description == "Slowly")
    #expect(details.card.color == "sky")
    let after = RoutineEditor(s)
    after.start(id)
    #expect(after.page?.draft.reminders == ["07:00"])
  }

  @Test func anEditorSaysWhatClosingItWouldLose() async throws {
    let editor = RoutineEditor(try await started())
    editor.start()
    #expect(!editor.changed)
    editor.name = "Read"
    #expect(editor.changed)
    editor.name = ""
    #expect(!editor.changed)
    let color = try #require(editor.page).draft.color
    editor.change(.color(color == "sky" ? "orange" : "sky"))
    #expect(editor.changed)
    editor.change(.color(color))
    #expect(!editor.changed)
  }

  @Test func anUnknownRoutineCannotBeEdited() async throws {
    let s = try await started()
    let editor = RoutineEditor(s)
    editor.start("no such routine")
    #expect(editor.missing)
    #expect(!editor.canSave)
  }

  // @feature:tasks.add-drag-plus
  @Test func theRoutineOfAPlusLetGoGoesThere() async throws {
    let s = try await started()
    for name in ["Read", "Run", "Swim"] { _ = try await made(s, name) }
    func today(_ count: Int) async throws -> [RoutineRow] {
      try await screen(s, .today, as: Today.self) { $0.routines.count == count }.routines
    }
    func add(_ name: String, at spot: RoutineSpot?) async throws -> String {
      let editor = RoutineEditor(s)
      editor.start(spot: spot)
      editor.name = name
      // The place stays with the draft while it's changed.
      editor.change(.color("green"))
      return try #require(await editor.save())
    }
    var rows = try await today(3)
    #expect(rows.map(\.name) == ["Read", "Run", "Swim"])

    // Between two on Today, and after the last.
    _ = try await add("Walk", at: RoutineSpot.today(before: 1, of: rows)?.spot)
    rows = try await today(4)
    #expect(rows.map(\.name) == ["Read", "Walk", "Run", "Swim"])
    _ = try await add("Yoga", at: RoutineSpot.today(before: 4, of: rows)?.spot)
    rows = try await today(5)
    #expect(rows.map(\.name) == ["Read", "Walk", "Run", "Swim", "Yoga"])

    // A done one is shown after the open ones: before it is after the last of those.
    s.tap(routine: rows[0].id, on: "2026-11-10", .ring)
    rows = try await screen(s, .today, as: Today.self) { $0.routines.last?.done == true }.routines
    #expect(rows.map(\.name) == ["Walk", "Run", "Swim", "Yoga", "Read"])
    for at in [4, 5] {
      let there = try #require(RoutineSpot.today(before: at, of: rows))
      #expect(there.at == 4 && there.spot == .beside(rows[3].id, before: false, category: ""))
    }
    // It stays in its place on the page while it's done: the next open one counts.
    let kept = [rows[0], rows[4], rows[1]]
    let there = try #require(RoutineSpot.today(before: 1, of: kept))
    #expect(there.at == 2 && there.spot == .beside(rows[1].id, before: true, category: ""))
    // All done: before them.
    #expect(RoutineSpot.today(before: 1, of: [rows[4]])?.at == 0)
    #expect(RoutineSpot.today(before: 0, of: []) == nil)

    // Into an empty category, and then beside the one in it.
    s.change(.add("Health"))
    let page = try await screen(s, .routines(), as: RoutinesPage.self) {
      $0.groups.contains { $0.kind.name == "Health" }
    }
    let health = try #require(page.groups.first { $0.kind.name == "Health" }?.kind.id)
    let first = try await add("Pills", at: .into(category: health))
    _ = try await screen(s, .routines(), as: RoutinesPage.self) {
      $0.groups.first { $0.kind.id == health }?.routines.count == 1
    }
    _ = try await add("Water", at: .init(before: 0, of: [first], category: health))
    let filled = try await screen(s, .routines(), as: RoutinesPage.self) {
      $0.groups.first { $0.kind.id == health }?.routines.count == 2
    }
    #expect(filled.groups.first { $0.kind.id == health }?.routines.map(\.name) == ["Water", "Pills"])

    // In a list, before the one it has: it's that list's too.
    #expect(RoutineSpot(before: 0, of: []) == nil)
    let home = try #require(await s.createList("Home"))
    let plants = try await made(s, "Plants", [.list(home)])
    _ = try await screen(s, .list(home), as: ListScreen.self) { $0.routines.count == 1 }
    _ = try await add("Bins", at: .init(before: 0, of: [plants]))
    let list = try await screen(s, .list(home), as: ListScreen.self) { $0.routines.count == 2 }
    #expect(list.routines.map(\.name) == ["Bins", "Plants"])
    #expect(s.problem == nil)
  }

  @Test func theDemosRoutinesHaveDaysBehindThem() async throws {
    let s = try await started()
    await s.fillDemoRoutines()
    let page = try await screen(s, .routines(), as: RoutinesPage.self) { page in
      page.groups.flatMap(\.routines).allSatisfy {
        ($0.recent ?? []).contains { $0.state == "done" || $0.state == "slip" }
      }
    }
    let cards = page.groups.flatMap(\.routines)
    #expect(Set(cards.map(\.name)) == ["Stretch", "Read", "Smoking", "Water the plants inside"])
    #expect(cards.first { $0.name == "Stretch" }?.stats.streak == 4)
    #expect(cards.first { $0.name == "Read" }?.stats.streak == 2)
    // @feature:habits.page
    for look in RoutinesPage.Look.allCases {
      let shown = try await screen(s, .routines(look), as: RoutinesPage.self)
      let card = try #require(shown.groups.flatMap(\.routines).first { $0.name == "Stretch" })
      #expect(shown.view == look)
      #expect((card.recent != nil) == (look == .table))
      // @feature:habits.table-swipe-days
      #expect(look != .table || shown.days.count == 30 && card.recent?.count == 30)
      #expect((card.week?.count == 7) == (look == .week))
      #expect((card.month != nil && shown.month?.weekdays.count == 7) == (look == .month))
      #expect((card.year.map { $0.count % 7 } == 0) == (look == .year))
      #expect(shown.days.isEmpty == [.month, .year, .compact].contains(look))
    }
    let plants = try #require(cards.first { $0.kind == .chore })
    #expect(plants.last?.you == true && plants.last?.days == 6)
    let tiles = try await screen(s, .tiles, as: Tiles.self)
    #expect(tiles.routines == 4)
    #expect(tiles.due > 0 && tiles.done <= tiles.due)
    #expect(!tiles.calendars && tiles.next == nil && tiles.nextChangeAt != nil)
    #expect(s.problem == nil)
    #expect(s.routineAsk == nil)
    #expect(s.undoable == nil)
  }
}
