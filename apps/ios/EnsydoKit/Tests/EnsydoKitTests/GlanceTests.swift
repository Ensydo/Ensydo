import Foundation
import Testing

@testable import EnsydoGlance
@testable import EnsydoKit

/// What the Today widget shows and does, against the real core.
@MainActor
struct GlanceTests {
  private let folder = FileManager.default.temporaryDirectory.appendingPathComponent(
    UUID().uuidString)
  private let keys = MemoryKeys()
  private let shared = MemoryKeys()
  private var book: GlanceBook { GlanceBook(shared) }
  /// `SessionTests.now`'s.
  private let today = "2026-11-10"

  private func session() -> Session {
    Session(
      keys: keys, folder: folder,
      locality: Locality(
        zone: "Europe/Berlin", language: "en", dayFirst: true, weekStartsOn: 1, inboxName: "Inbox"),
      clock: { SessionTests.now }, widget: shared)
  }
  private func started() async throws -> Session {
    let s = session()
    await s.start()
    await s.startLocal()
    try #require(s.phase == .open)
    return s
  }
  private func wait(_ what: String, _ there: () -> Bool) async throws {
    for _ in 0..<500 {
      if there() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("never: \(what)")
  }
  private var rows: [Glance.Row] {
    if case .tasks(let glance, _) = book.shown() { glance.rows(on: today) } else { [] }
  }
  private var store: String? { if case .tasks(_, let of) = book.shown() { of } else { nil } }
  private func kept(_ glance: Glance, of store: String) throws -> Bool {
    try book.open(store)
    return try book.keep(glance, of: store)
  }
  private var titles: [String] { rows.map(\.title) }

  // @feature:capture.today-widget
  @Test func itHasTodaysTasksWithTheirTimes() async throws {
    let s = try await started()
    var told = 0
    s.onGlance = { told += 1 }
    await s.add("Call Grandma 18:00 !high", from: .today)
    await s.add("Water the plants tomorrow", from: .today)
    try await wait("the row") { titles == ["Call Grandma"] }
    #expect(rows.first?.priority == 3)
    #expect(rows.first?.due?.time == "18:00")
    #expect(rows.first?.late == false)
    try await wait("the widget told") { told > 0 }
    // As tomorrow will look, with the app closed: today's is late then.
    try await wait("tomorrow's") {
      if case .tasks(let g, _) = book.shown() { g.rows(on: "2026-11-11").count == 2 } else { false }
    }
    guard case .tasks(let glance, _) = book.shown() else { return }
    #expect(glance.rows(on: "2026-11-11").map(\.late) == [true, false])
    #expect(glance.rows(on: "2026-11-11").first?.due?.word == .yesterday)
  }

  // @feature:capture.today-widget
  @Test func aTickIsWritten() async throws {
    let s = try await started()
    let id = try #require(await s.add("Water the plants today", from: .today))
    try await wait("the row") { titles == ["Water the plants"] }
    await s.tickOff(try #require(rows.first).done, of: try #require(store))
    #expect(titles.isEmpty)
    let model = ScreenModel<TaskCard>(.task(id), s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    try await wait("the task done") { model.shown.model?.row.done == true }
    #expect(try book.read()?.ticks == [])
  }

  /// The tick starts the app: nothing is open yet.
  // @feature:capture.today-widget
  @Test func aTickWorksWithTheAppClosed() async throws {
    let s = try await started()
    let id = try #require(await s.add("Stretch every day", from: .today))
    try await wait("the row") { titles == ["Stretch"] }
    let (tick, of) = (try #require(rows.first).done, try #require(store))
    s.close()

    let again = session()
    await again.tickOff(tick, of: of)
    // iOS may stop the app right after: the next day's row is there by then.
    if case .tasks(let g, _) = book.shown() {
      #expect(g.rows(on: "2026-11-11").first?.done.occ == "2026-11-11")
    } else {
      Issue.record("nothing in the widget")
    }
    // Seen twice, it's still only that day's.
    await again.tickOff(tick, of: of)
    #expect(again.phase == .open)
    let model = ScreenModel<TaskCard>(.task(id), again.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    try await wait("the card") { model.shown.model != nil }
    #expect(model.shown.model?.row.done == false)
    try await wait("tomorrow's") {
      if case .tasks(let g, _) = book.shown() {
        g.rows(on: today).isEmpty && g.rows(on: "2026-11-11").first?.done.occ == "2026-11-11"
      } else {
        false
      }
    }
  }

  /// Kept, and then the app was stopped: the next start writes it.
  @Test func aTickThatWaitsIsWrittenAtTheNextStart() async throws {
    let s = try await started()
    await s.add("Water the plants today", from: .today)
    try await wait("the row") { titles == ["Water the plants"] }
    s.close()
    #expect(try book.tick(try #require(rows.first).done, of: try #require(store)))
    #expect(titles.isEmpty)
    let again = session()
    await again.start()
    try await wait("it written") { (try? book.read()?.ticks) == [] }
    #expect(titles.isEmpty)
    #expect(again.problem == nil)
  }

  @Test func nothingIsLeftOfAProfileThatIsGone() async throws {
    let s = try await started()
    await s.add("Water the plants today", from: .today)
    try await wait("the row") { !titles.isEmpty }
    #expect(await s.deleteLocal() == nil)
    #expect(shared.read(GlanceBook.name) == nil)
    #expect(book.shown() == .nobody)
  }

  /// The Keychain didn't let go of it at first.
  @Test func aDeleteThatFailsIsTriedAgain() async throws {
    final class Slow: KeyStore, @unchecked Sendable {
      let keys = MemoryKeys()
      var failed = 0
      func read(_ name: String) -> Data? { keys.read(name) }
      func write(_ name: String, _ value: Data) { keys.write(name, value) }
      func delete(_ name: String) throws {
        failed += 1
        if failed == 1 { throw KeyStoreError(status: -34) }
        keys.delete(name)
      }
    }
    let slow = Slow()
    let glancing = Glancing(slow)
    glancing.open("x") { true }
    glancing.forget("x")
    await glancing.done()
    #expect(GlanceBook(slow).shown() == .nobody)
    #expect(slow.failed == 2)
  }

  /// Ticked off just before the tasks go into an account: written with them. After that there's no
  /// box until a profile is open again.
  @Test func aTickIsWrittenBeforeSyncingStarts() async throws {
    let s = try await started()
    let id = try #require(await s.add("Water the plants today", from: .today))
    try await wait("the row") { titles == ["Water the plants"] }
    let (tick, of) = (try #require(rows.first).done, try #require(store))
    #expect(try book.tick(tick, of: of))
    #expect(await s.startSyncing() == nil)
    try await wait("nothing to tick") { book.shown() == .nobody }
    await s.tickOff(tick, of: of)
    #expect(s.phase == .welcome)

    await s.resumeLocal()
    #expect(s.phase == .open)
    let model = ScreenModel<TaskCard>(.task(id), s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    try await wait("the task done") { model.shown.model?.row.done == true }
    try await wait("the widget again") { store == of }
  }

  /// iOS keeps the Keychain of an app that was deleted.
  @Test func nothingIsLeftWithoutAProfile() async throws {
    _ = try kept(Glance(tasks: [], days: [], timeFormat: "auto"), of: "gone")
    await session().start()
    try await wait("nothing kept") { shared.read(GlanceBook.name) == nil }
  }

  private let two = Glance(
    tasks: [
      .init(id: "a", title: "A", priority: 0, occ: "2026-11-09"),
      .init(id: "b", title: "B", priority: 0, occ: "2026-11-11"),
    ],
    days: [
      .init(
        date: "2026-11-10",
        rows: [
          .init(
            due: DateFact(date: "2026-11-09", time: nil, days: -1, word: .yesterday), late: true)
        ]),
      .init(
        date: "2026-11-11",
        rows: [
          .init(due: DateFact(date: "2026-11-09", time: nil, days: -2, word: .weekday), late: true),
          .init(due: nil, late: false),
        ]),
    ], timeFormat: "24")

  @Test func aDayItHasNoneForTakesTheLastOnesWithoutDates() {
    #expect(two.rows(on: "2026-11-01").map(\.title) == ["A"])
    #expect(two.rows(on: "2026-11-11").map(\.due?.word) == [.weekday, nil])
    let later = two.rows(on: "2026-12-01")
    #expect(later.map(\.title) == ["A", "B"])
    #expect(later.allSatisfy { $0.due == nil })
  }

  /// Drawn anew as each day begins, where the person is: over a change of the clocks too.
  @Test func itIsDrawnAnewEachMidnight() throws {
    var berlin = Calendar(identifier: .buddhist)
    berlin.timeZone = try #require(TimeZone(identifier: "Europe/Berlin"))
    let glance = Glance(
      tasks: [],
      days: ["2026-10-24", "2026-10-25", "2026-10-26"].map { .init(date: $0, rows: []) },
      timeFormat: "auto")
    let iso = ISO8601DateFormatter()
    func starts(_ now: String) throws -> [String] {
      try glance.starts(from: #require(iso.date(from: now)), in: berlin).map {
        iso.string(from: $0)
      }
    }
    // Still the 24th in London.
    #expect(
      Glance.day(of: try #require(iso.date(from: "2026-10-24T22:30:00Z")), in: berlin)
        == "2026-10-25")
    #expect(
      try starts("2026-10-24T10:00:00Z")
        == [
          "2026-10-24T10:00:00Z", "2026-10-24T22:00:00Z", "2026-10-25T23:00:00Z",
          "2026-10-26T23:00:00Z",
        ])
    // All its days are over: the next midnight still counts.
    #expect(try starts("2026-11-02T10:00:00Z") == ["2026-11-02T10:00:00Z", "2026-11-02T23:00:00Z"])
  }

  /// A tapped row opens its task, and nothing but that.
  @Test func onlyATaskOfTheOpenProfileOpens() async throws {
    let s = try await started()
    let id = try #require(await s.add("Water the plants today", from: .today))
    try await wait("the row") { !titles.isEmpty }
    let of = try #require(store)
    #expect(await s.shows(id, of: of))
    #expect(await !s.shows(id, of: "another"))
    #expect(await !s.shows(UUID().uuidString.lowercased(), of: of))
    for wrong in ["", "today", id.uppercased(), "\(id)/x"] {
      #expect(await !s.shows(wrong, of: of))
    }
    s.trash([id])
    try await wait("the row gone") { titles.isEmpty }
    #expect(await !s.shows(id, of: of))
    s.close()
    #expect(await !s.shows(id, of: of))
  }

  @Test func aTickTakesItsRowFromEveryDay() throws {
    _ = try kept(two, of: "x")
    #expect(try book.tick(.init(id: "a", occ: "2026-11-09"), of: "x"))
    guard case .tasks(let left, _) = book.shown() else { return #expect(Bool(false)) }
    #expect(left.rows(on: "2026-11-10").isEmpty)
    #expect(left.rows(on: "2026-11-11").map(\.title) == ["B"])
    // Another date of the same task isn't it.
    #expect(two.without([.init(id: "a", occ: "2026-11-10")]) == two)
    // The core's newest may still have its row: the tick waits, and hides it.
    #expect(try !book.keep(two, of: "x"))
    #expect(book.shown() == .tasks(left, of: "x"))
    try book.settle(.init(id: "a", occ: "2026-11-09"), of: "x")
    #expect(try book.read()?.ticks == [])
    #expect(book.shown() == .tasks(left, of: "x"))
  }

  /// Signed out and in again to the same store: nothing of before is there.
  @Test func aStoreOpenedAgainStartsEmpty() throws {
    _ = try kept(two, of: "x")
    #expect(try book.tick(.init(id: "a", occ: "2026-11-09"), of: "x"))
    try book.forget("x")
    #expect(try !book.keep(two, of: "x"))
    #expect(book.shown() == .nobody)
    try book.open("x")
    #expect(book.shown() == .unknown)
    #expect(try book.ticks(of: "x").isEmpty)
  }

  /// One closed again before its turn came leaves no entry.
  @Test func aStoreClosedMeanwhileMakesNoEntry() async {
    let glancing = Glancing(shared)
    var open = true
    glancing.open("x") { open }
    open = false
    #expect(await glancing.ticks(of: "x").isEmpty)
    #expect(book.shown() == .nobody)
    glancing.open("y") { true }
    #expect(await glancing.ticks(of: "y").isEmpty)
    #expect(book.shown() == .unknown)
  }

  /// The Keychain took no tick: the row stays, and nothing is done.
  @Test func aTickThatCannotBeKeptDoesNothing() async throws {
    final class Full: KeyStore, @unchecked Sendable {
      let keys = MemoryKeys()
      var full = false
      func read(_ name: String) -> Data? { keys.read(name) }
      func write(_ name: String, _ value: Data) throws {
        if full { throw KeyStoreError(status: -34) }
        keys.write(name, value)
      }
      func delete(_ name: String) { keys.delete(name) }
    }
    let full = Full()
    let s = Session(keys: keys, folder: folder, clock: { SessionTests.now }, widget: full)
    await s.start()
    await s.startLocal()
    let id = try #require(await s.add("Water the plants today", from: .today))
    let book = GlanceBook(full)
    func row() -> Glance.Row? {
      if case .tasks(let glance, _) = book.shown() { glance.rows(on: today).first } else { nil }
    }
    try await wait("the row") { row() != nil }
    guard case .tasks(_, let of) = book.shown() else { return }
    full.full = true
    await s.tickOff(try #require(row()).done, of: of)
    #expect(row()?.title == "Water the plants")
    let model = ScreenModel<TaskCard>(.task(id), s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    try await wait("the card") { model.shown.model != nil }
    #expect(model.shown.model?.row.done == false)
  }

  /// The app was stopped once the core had it, before its tick was gone: once more changes nothing,
  /// for a repeating task neither.
  @Test func aTickThatWasWrittenIsNotWrittenTwice() async throws {
    let s = try await started()
    let id = try #require(await s.add("Stretch every day", from: .today))
    try await wait("the row") { titles == ["Stretch"] }
    let (tick, of) = (try #require(rows.first).done, try #require(store))
    #expect(await s.tickedOff(tick.id, occ: tick.occ))
    s.close()
    #expect(try book.tick(tick, of: of))

    let again = session()
    await again.start()
    #expect(try book.read()?.ticks == [])
    let model = ScreenModel<TaskCard>(.task(id), again.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    try await wait("the card") { model.shown.model != nil }
    #expect(model.shown.model?.row.done == false)
    try await wait("tomorrow's") {
      if case .tasks(let g, _) = book.shown() {
        g.rows(on: today).isEmpty && g.rows(on: "2026-11-11").first?.done.occ == "2026-11-11"
      } else {
        false
      }
    }
  }

  /// Nothing could be written: it waits, its row stays gone, and the next start tries again.
  @Test func aTickThatCouldNotBeWrittenWaits() async throws {
    let s = try await started()
    await s.add("Water the plants today", from: .today)
    try await wait("the row") { titles == ["Water the plants"] }
    #expect(try book.tick(try #require(rows.first).done, of: try #require(store)))
    s.close()
    await s.writeTicks(opening: true)
    #expect(try book.read()?.ticks.count == 1)
    #expect(titles.isEmpty)
    await session().start()
    #expect(try book.read()?.ticks == [])
  }

  @Test func anotherProfilesRowsGo() throws {
    _ = try kept(two, of: "x")
    try book.forget("y")
    #expect(book.shown() == .tasks(two, of: "x"))
    try book.open("y")
    #expect(book.shown() == .unknown)
    #expect(try book.ticks(of: "x").isEmpty)
    // Late, once it's another's or nobody's: brings nothing back.
    #expect(try !book.keep(two, of: "x"))
    #expect(book.shown() == .unknown)
    try book.forget()
    #expect(try !book.keep(two, of: "y"))
    #expect(book.shown() == .nobody)
  }

  /// A widget drawn for a profile that's gone may still be on screen.
  @Test func aTickForAnotherProfileDoesNothing() async throws {
    let s = try await started()
    await s.add("Water the plants today", from: .today)
    try await wait("the row") { !titles.isEmpty }
    let tick = try #require(rows.first).done
    await s.tickOff(tick, of: "another")
    #expect(titles == ["Water the plants"])
    #expect(try book.read()?.ticks == [])
    try book.forget()
    #expect(try !book.tick(tick, of: "another"))
    #expect(book.shown() == .nobody)
  }

  /// Reopened after its tick was written: it stays open at the next start.
  @Test func aReopenedTaskStaysOpen() async throws {
    let s = try await started()
    let id = try #require(await s.add("Water the plants today", from: .today))
    try await wait("the row") { !titles.isEmpty }
    let (tick, of) = (try #require(rows.first).done, try #require(store))
    await s.tickOff(tick, of: of)
    let model = ScreenModel<TaskCard>(.task(id), s.hub)
    let running = Task { await model.run() }
    try await wait("the task done") { model.shown.model?.row.done == true }
    s.reopen([id])
    try await wait("the row again") { titles == ["Water the plants"] }
    running.cancel()
    s.close()
    let again = session()
    await again.start()
    try await Task.sleep(for: .milliseconds(200))
    #expect(titles == ["Water the plants"])
  }

  /// Before the phone was unlocked once: nothing says that nobody is signed in.
  @Test func aLockedKeychainIsNotNobody() {
    struct Locked: KeyStore {
      func read(_ name: String) throws(KeyStoreError) -> Data? {
        throw KeyStoreError(status: -25308)
      }
      func write(_ name: String, _ value: Data) throws { throw KeyStoreError(status: -25308) }
      func delete(_ name: String) throws { throw KeyStoreError(status: -25308) }
    }
    #expect(GlanceBook(Locked()).shown() == .unknown)
    #expect(GlanceBook(MemoryKeys()).shown() == .nobody)
  }
}
