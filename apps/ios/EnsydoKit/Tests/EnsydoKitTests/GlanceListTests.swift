import Foundation
import Testing

@testable import EnsydoGlance
@testable import EnsydoKit

/// What a list widget shows and does, against the real core.
@MainActor
struct GlanceListTests {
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
  private var store: String { get throws { try #require(try book.read()).store } }

  private func said(_ line: GlanceList.Line) -> String {
    switch line {
    case .section(let name): "# \(name)"
    case .day(let day): "# \(day.word.rawValue) \(day.date)"
    case .later: "# later"
    case .task(let row): row.title
    }
  }
  private func lines(_ place: GlancePlace, on day: String? = nil) -> [String]? {
    guard case .tasks(let list, _) = book.shown(place) else { return nil }
    return list.lines(on: day ?? today).lines.map(said)
  }
  private func row(_ title: String, _ place: GlancePlace) throws -> Glance.Row {
    guard case .tasks(let list, _) = book.shown(place) else { throw KeyStoreError(status: 0) }
    return try #require(
      list.lines(on: today).lines.lazy.compactMap {
        if case .task(let row) = $0, row.title == title { row } else { nil }
      }.first)
  }

  // @feature:capture.list-widget
  @Test func severalPlacesAtOnce() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    await s.add("Paint the fence", from: .list(home))
    await s.add("Buy milk", from: .today)
    await s.add("Call Grandma tomorrow 16:30", from: .upcoming)
    // Not on the home screen: nothing is kept of it, but it can be chosen.
    try await wait("the choices") {
      book.places()?.areas.flatMap(\.lists).contains { $0.id == home && $0.name == "Home" } == true
    }
    #expect(book.shown(.list(home)) == .unfilled(of: try store))

    var told = 0
    s.onGlance = { told += 1 }
    s.glance(at: [.list(home), .inbox, .today, .upcoming])
    try await wait("each") {
      lines(.list(home)) == ["Paint the fence"] && lines(.inbox)?.count == 2
        && lines(.today) == ["Buy milk"]
        && lines(.upcoming)?.last == "Call Grandma"
    }
    #expect(lines(.upcoming)?.contains("# tomorrow 2026-11-11") == true)
    #expect(told > 0)
    guard case .tasks(let list, _) = book.shown(.list(home)) else { return }
    #expect((list.name, list.viewOnly) == ("Home", false))
    #expect(list.icon != nil)
    let call = try row("Call Grandma", .upcoming)
    #expect(call.timeOnly)
    #expect(call.due?.time == "16:30")

    // One taken away: nothing of it stays.
    s.glance(at: [.inbox])
    try await wait("only the Inbox") { (try? book.read()?.lists?.keys.sorted()) == ["inbox"] }
  }

  /// In one widget, it's gone from all, and from the core.
  // @feature:capture.list-widget
  @Test func aTickIsWrittenAndGoneEverywhere() async throws {
    let s = try await started()
    let id = try #require(await s.add("Water the plants", from: .today))
    s.glance(at: [.inbox, .today])
    try await wait("both") {
      lines(.inbox) == ["Water the plants"] && lines(.today) == ["Water the plants"]
    }
    await s.tickOff(try row("Water the plants", .inbox).done, of: try store)
    #expect(lines(.inbox) == [])
    #expect(lines(.today) == [])
    let model = ScreenModel<TaskCard>(.task(id), s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    try await wait("the task done") { model.shown.model?.row.done == true }
  }

  /// iOS starts the app for a tap on a widget it knows nothing of, and stops it right after.
  // @feature:capture.list-widget
  @Test func aNewWidgetIsFilledWithTheAppClosed() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    await s.add("Paint the fence", from: .list(home))
    await s.settled()
    let of = try store
    s.close()
    #expect(book.shown(.list(home)) == .unfilled(of: of))

    let again = session()
    await again.fill(.list(home), of: of)
    #expect(lines(.list(home)) == ["Paint the fence"])
    // Another profile's isn't.
    await again.fill(.inbox, of: "other")
    #expect(book.shown(.inbox) == .unfilled(of: of))
    again.close()

    // The next start goes on with it before iOS says what's on the home screen.
    let third = session()
    await third.start()
    await third.add("Oil the door", from: .list(home))
    try await wait("the new one") { lines(.list(home))?.count == 2 }
  }

  @Test func aListThatIsGoneIsSaid() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    await s.add("Paint the fence", from: .list(home))
    s.glance(at: [.list(home)])
    try await wait("it") { lines(.list(home)) == ["Paint the fence"] }
    s.archiveList(home)
    try await wait("it gone") { book.shown(.list(home)) == .gone }
    #expect(try book.read()?.lists?.isEmpty == true)
    s.archiveList(home, false)
    try await wait("it back") { lines(.list(home)) == ["Paint the fence"] }
  }

  @Test func nothingIsLeftAfterwards() async throws {
    let s = try await started()
    await s.add("Water the plants", from: .today)
    s.glance(at: [.inbox])
    try await wait("it") { lines(.inbox)?.isEmpty == false }
    #expect(await s.deleteLocal() == nil)
    #expect(shared.read(GlanceBook.name) == nil)
    #expect(book.shown(.inbox) == .nobody)
    #expect(book.places() == nil)
  }

  // MARK: Without the core

  private func list(_ days: [GlanceList.Day], tasks: Int) -> GlanceList {
    GlanceList(
      name: "Home", icon: .emoji("🏡"), color: nil, viewOnly: false,
      tasks: (0..<tasks).map { .init(id: "t\($0)", title: "T\($0)", priority: 0, occ: "") },
      days: days, timeFormat: "auto")
  }
  private func section(_ name: String) -> GlanceList.Item {
    .init(head: .init(kind: "section", name: name))
  }
  private func at(_ n: Int, _ due: DateFact? = nil, timeOnly: Bool = false) -> GlanceList.Item {
    .init(at: n, due: due, timeOnly: timeOnly, late: false)
  }

  @Test func aHeadingGoesWithItsLastTask() {
    let all = list(
      [.init(date: today, items: [at(0), section("A"), at(1), section("B"), at(2)], more: 3)],
      tasks: 3)
    #expect(all.lines(on: today).count == 6)
    let left = all.without([.init(id: "t1", occ: "")])
    #expect(left.lines(on: today).lines.map(said) == ["T0", "# B", "T2"])
    #expect(left.lines(on: today).count == 5)
    #expect(left.tasks.count == 2)
    // Another of its dates stays.
    #expect(all.without([.init(id: "t1", occ: "x")]) == all)
  }

  @Test func whatIsCutIsStillCounted() {
    let all = list(
      [
        .init(date: today, items: [at(3), section("A"), at(1), section("B"), at(0)], more: 1),
        .init(date: "2026-11-11", items: [at(2)], more: 0),
      ], tasks: 5)
    let cut = all.cut(to: 2)
    #expect(cut.lines(on: today).lines.map(said) == ["T3", "# A", "T1"])
    #expect(cut.lines(on: today).count == 4)
    #expect(cut.lines(on: "2026-11-11").lines.map(said) == ["T2"])
    #expect(cut.tasks.map(\.id) == ["t1", "t2", "t3"])
  }

  /// The app wasn't opened for days: "tomorrow" would be wrong.
  @Test func pastTheLastDayItSaysDates() {
    let tomorrow = DateFact(date: "2026-11-11", time: "16:30", days: 1, word: .tomorrow)
    let upcoming = list(
      [
        .init(
          date: today,
          items: [.init(head: .init(kind: "day", day: tomorrow)), at(0, tomorrow, timeOnly: true)],
          more: 0)
      ], tasks: 1)
    #expect(upcoming.lines(on: today).lines.map(said) == ["# tomorrow 2026-11-11", "T0"])
    #expect(
      upcoming.lines(on: "2026-11-20").lines.map(said) == ["# dateWithYear 2026-11-11", "T0"])
    let plain = list([.init(date: today, items: [at(0, tomorrow, timeOnly: true)], more: 0)], tasks: 1)
    guard case .task(let row) = plain.lines(on: "2026-11-20").lines.first else {
      return #expect(Bool(false))
    }
    #expect(row.due?.word == .dateWithYear)
    #expect(row.timeOnly == false)
  }

  /// Among one's own, on Today and Upcoming: only those of a list that's only looked at have no box.
  // @feature:capture.list-widget
  @Test func aTaskThatIsOnlyLookedAtHasNoBox() throws {
    let tasks = #"""
      [{"id":"a","title":"Mine","priority":0,"occ":""},
       {"id":"b","title":"Theirs","priority":0,"occ":"","viewOnly":true}]
      """#
    func boxes(_ rows: [Glance.Row]) -> [Bool] { rows.map { !$0.viewOnly } }
    let glance = try JSONDecoder().decode(
      Glance.self,
      from: Data(
        #"{"tasks":\#(tasks),"days":[{"date":"\#(today)","rows":[{"late":false},{"late":false}]}],"timeFormat":"auto"}"#
          .utf8))
    #expect(boxes(glance.rows(on: today)) == [true, false])
    // As it's kept for the widget.
    let kept = try JSONDecoder().decode(Glance.self, from: JSONEncoder().encode(glance))
    #expect(boxes(kept.rows(on: today)) == [true, false])

    func list(_ viewOnly: Bool) throws -> [Glance.Row] {
      try JSONDecoder().decode(
        GlanceList.self,
        from: Data(
          #"{"viewOnly":\#(viewOnly),"tasks":\#(tasks),"days":[{"date":"\#(today)","items":[{"at":0},{"at":1}],"more":0}],"timeFormat":"auto"}"#
            .utf8)
      ).lines(on: today).lines.compactMap { if case .task(let row) = $0 { row } else { nil } }
    }
    #expect(boxes(try list(false)) == [true, false])
    #expect(boxes(try list(true)) == [false, false])
  }

  @Test func aHeadingIsNeverTheLastLine() {
    let lines = list(
      [.init(date: today, items: [at(0), section("A"), at(1), section("B"), at(2)], more: 0)],
      tasks: 3
    ).lines(on: today).lines
    func fits(_ space: Double) -> [String] {
      GlanceList.fitting(lines, in: space, task: 30, heading: 20).map(said)
    }
    #expect(fits(200) == ["T0", "# A", "T1", "# B", "T2"])
    #expect(fits(129) == ["T0", "# A", "T1"])
    #expect(fits(79) == ["T0"])
    #expect(fits(5) == ["T0"])
    // The first task's too, where the text is large: a heading alone would push it out.
    func led(_ space: Double) -> [String] {
      GlanceList.fitting(Array(lines.dropFirst()), in: space, task: 30, heading: 20).map(said)
    }
    #expect(led(50) == ["# A", "T1"])
    #expect(led(49) == ["T1"])
    #expect(led(5) == ["T1"])
    #expect(GlanceList.fitting([], in: 100, task: 30, heading: 20).isEmpty)
  }

  @Test func onlyWhatIsAPlaceIsRead() {
    let id = UUID().uuidString.lowercased()
    for place in [GlancePlace.inbox, .today, .upcoming, .list(id)] {
      #expect(GlancePlace(id: place.id) == place)
    }
    #expect(GlancePlace(id: "list:../x") == nil)
    #expect(GlancePlace(id: "list:\(id.uppercased())") == nil)
    #expect(GlancePlace(id: "") == nil)
  }

  /// On the lock screen a tap opens the list by an address, which names a place and nothing else.
  @Test func aLockScreenWidgetNamesItsPlace() throws {
    let list = GlancePlace.list(UUID().uuidString.lowercased())
    for place in [GlancePlace.inbox, list] {
      let link = try #require(place.link(of: "s"))
      let there = try #require(GlancePlace.linked(link))
      #expect(there.place == place && there.store == "s")
    }
    for other in [
      "https://place?id=inbox&of=s", "ensydo-widget://task?id=inbox&of=s",
      "ensydo-widget://place?id=list:../x&of=s", "ensydo-widget://place?id=inbox",
    ] {
      let url = try #require(URL(string: other))
      #expect(GlancePlace.linked(url) == nil)
    }
  }

  /// After a log-in the store is empty until the first sync: the list of a widget isn't gone then.
  @Test func aListThatIsStillToComeIsNotGone() async throws {
    shared.write(GlanceBook.name, Data(#"{"store":"s","ticks":[]}"#.utf8))
    let home = GlancePlace.list(UUID().uuidString.lowercased())
    #expect(try book.lose(home, of: "s", surely: false) == false)
    #expect(book.shown(home) == .unfilled(of: "s"))
    // One that was shown is.
    _ = try book.keep(list([.init(date: today, items: [at(0)], more: 0)], tasks: 1), at: home, of: "s")
    #expect(try book.lose(home, of: "s", surely: false))
    #expect(book.shown(home) == .gone)
    // And stays so, until it's back.
    #expect(try book.lose(home, of: "s", surely: false) == false)
    #expect(book.shown(home) == .gone)

    let s = try await started()
    let glancing = try #require(s.glancing)
    let placed = PlacedLists(glancing, s.hub)
    defer { placed.close() }
    placed.open(try store, whole: false)
    placed.show([home, .inbox])
    try await wait("the Inbox") { lines(.inbox) == [] }
    await placed.written()
    await glancing.done()
    #expect(book.shown(home) == .unfilled(of: try store))
    placed.synced()
    try await wait("it gone") { book.shown(home) == .gone }
  }

  /// What an app from before list widgets left.
  @Test func anOlderEntryIsStillRead() throws {
    shared.write(GlanceBook.name, Data(#"{"store":"s","ticks":[]}"#.utf8))
    #expect(book.shown(.inbox) == .unfilled(of: "s"))
    #expect(try book.keep(list([.init(date: today, items: [at(0)], more: 0)], tasks: 1), at: .inbox, of: "s"))
    #expect(lines(.inbox) == ["T0"])
    #expect(try book.lose(.today, of: "other", surely: true) == false)
  }
}
