import Foundation
import Observation
import Testing

@testable import EnsydoKit

/// The driver, the hub and the models against the real core and a store on disk.
@MainActor
struct SessionTests {
  let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  let keys = MemoryKeys()
  /// Tuesday 2026-11-10, 9:41 in Berlin.
  nonisolated static let now = ISO8601DateFormatter().date(from: "2026-11-10T09:41:00+01:00")!

  func session(
    calendars: any CalendarNet = CalendarHttp(), clock: @escaping @Sendable () -> Date = { Self.now }
  ) -> Session {
    let s = Session(
      keys: keys, folder: folder,
      locality: Locality(
        zone: "Europe/Berlin", language: "en", dayFirst: true, weekStartsOn: 1, inboxName: "Inbox"),
      clock: clock, calendars: calendars)
    s.paints = FilesTests.paints
    return s
  }

  /// A session with a new local profile.
  func started(calendars: any CalendarNet = CalendarHttp()) async throws -> Session {
    let s = session(calendars: calendars)
    await s.start()
    #expect(s.phase == .welcome)
    await s.startLocal()
    try #require(s.phase == .open)
    return s
  }

  /// The screen once it meets `until`; what it was last if that takes over 5 s.
  func screen<M: Decodable & Sendable>(
    _ s: Session, _ key: ScreenKey, as _: M.Type = M.self, until: (M) -> Bool = { (_: M) in true }
  ) async throws -> M {
    let model = ScreenModel<M>(key, s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    for _ in 0..<500 {
      if let m = model.shown.model, until(m) { return m }
      try await Task.sleep(for: .milliseconds(10))
    }
    return try #require(model.shown.model)
  }

  /// Up to five seconds; what isn't there by then fails the check after it.
  func until(_ what: () -> Bool) async {
    for _ in 0..<500 where !what() { try? await Task.sleep(for: .milliseconds(10)) }
  }

  // @feature:feedback.screenshot-take
  @Test func whatTheUserNamedOnTheScreensIsKnown() async throws {
    let s = try await started()
    let list = try #require(await s.createList("Travel", icon: nil, color: nil))
    await s.add("Settings", from: .list(list))
    let model = ScreenModel<ListScreen>(.list(list), s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    await until { model.shown.model?.name == "Travel" }
    var words: Set<String> = []
    for _ in 0..<100 where !words.isSuperset(of: ["Travel", "Settings"]) {
      words = await s.hub.words() ?? []
      try await Task.sleep(for: .milliseconds(20))
    }
    #expect(words.isSuperset(of: ["Travel", "Settings"]))
    #expect(Greying.own(["Travel", "Settings", "Take screenshot"], without: words) == ["Take screenshot"])
  }

  // @feature:attachments.add
  // @feature:onboarding.local-mode
  @Test func withoutAnAccountFilesStayOnTheDeviceAfterARestartToo() async throws {
    let first = try await started()
    let inbox = try #require(try await screen(first, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    await first.add("Look into a standing desk", from: .other)
    let s = session()
    await s.start()
    let list = try await screen(s, .list(inbox.id), as: ListScreen.self) { !$0.parts.isEmpty }
    let task = try #require(list.parts.flatMap(\.rows).first?.task.id)
    let words = Data("120 x 80".utf8)
    let file = try #require(await s.files.take(words, name: "size.txt", type: "text/plain"))
    s.files.attach([file], to: task)
    let card = try await screen(s, .task(task), as: TaskCard.self) { !$0.attachments.isEmpty }
    #expect(s.files.uploads.isEmpty)
    let kept = try #require(card.attachments.first)
    let opened = try #require(await s.files.open(kept, of: task))
    #expect(try Data(contentsOf: opened.url) == words)
    s.files.close(opened)
  }

  @Test func localModeStartsWithAnInboxAndOpensAgain() async throws {
    let s = try await started()
    let inbox = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    await s.add("Look into a standing desk", from: .other)

    let again = session()
    await again.start()
    #expect(again.phase == .open)
    let list = try await screen(again, .list(inbox.id), as: ListScreen.self) { !$0.parts.isEmpty }
    #expect(list.inbox)
    #expect(list.parts.flatMap(\.rows).map(\.task.title) == ["Look into a standing desk"])
  }

  // @feature:tasks.title
  @Test func aLinkInATitleIsReadByItsWords() async throws {
    let s = try await started()
    let inbox = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    await s.add("Read [the 🚰 guide](https://example.org/tap) or www.example.org now", from: .other)
    let list = try await screen(s, .list(inbox.id), as: ListScreen.self) { !$0.parts.isEmpty }
    let task = try #require(list.parts.flatMap(\.rows).first).task
    #expect(task.name == "Read the 🚰 guide or www.example.org now")
    #expect(task.titlePieces.map(\.start) == [0, 6, 44, 48, 63])
    #expect(task.titlePieces.compactMap(\.url?.host) == ["example.org", "www.example.org"])

    await s.add("Plain, with [no link](", from: .other)
    let both = try await screen(s, .list(inbox.id), as: ListScreen.self) { $0.parts.flatMap(\.rows).count == 2 }
    let plain = try #require(both.parts.flatMap(\.rows).map(\.task).first { $0.id != task.id })
    #expect(!plain.hasTitleLinks)
    #expect(plain.name == plain.title)
  }

  @Test func aBareLinkToATaskIsReadByThatTasksTitle() throws {
    let text = #"""
      [{"id":"a","listId":"l","listName":"","kind":"task","title":"See https://x.org/t/abc","done":false,
      "cancelled":false,"hasNotes":false,"priority":0,"pinned":false,"overdue":false,"evening":false,"tags":[],
      "comments":0,"unread":0,"attachments":0,"titleLinks":[{"from":4,"to":23,"text":"https://x.org/t/abc",
      "url":"https://x.org/t/abc","bare":true,"task":"abc"}]}]
      """#
    let screen = #"{"rows":\#(text),"linkedTasks":[{"code":"abc","id":"b","title":"Buy milk","done":false}]}"#
    struct Rows: Decodable { let rows: [TaskRow] }
    let decoder = JSONDecoder()
    let linked = try #require(try TitleLink.Tasks(screen, Data(screen.utf8)))
    decoder.userInfo[TitleLink.Tasks.key] = linked
    #expect(try decoder.decode(Rows.self, from: Data(screen.utf8)).rows.first?.name == "See Buy milk")
    // One that's gone: its address.
    #expect(try JSONDecoder().decode(Rows.self, from: Data(screen.utf8)).rows.first?.name == "See https://x.org/t/abc")
    #expect(try TitleLink.Tasks(text, Data(text.utf8)) == nil)
  }

  // @feature:tasks.task-links
  @Test func aLinkToATaskIsReadByItsTitleAndLeadsToIt() async throws {
    let s = try await started()
    let milk = try #require(await s.add("Buy milk", from: .other))
    let code = try await screen(s, .task(milk), as: TaskCard.self).code
    let url = try #require(URL(string: "https://x.org/t/\(code)"))
    let id = try #require(await s.add("Cook", from: .other))
    let cook = try await screen(s, .task(id), as: TaskCard.self)
    #expect(cook.linked.isEmpty)
    s.note(cook.row, "First <\(url.absoluteString)>", over: "")
    let card = try await screen(s, .task(id), as: TaskCard.self) { !$0.linked.isEmpty }
    #expect(card.linked.map(\.title) == ["Buy milk"])

    // The core takes the address with and without its ends, and the code alone; own words stay.
    func reads(_ words: String) throws -> [String] {
      let note = try #require(NoteText("[\(words)](\(url.absoluteString))", server: URL(string: "https://x.org")))
      guard case .line(let line) = note.blocks.first else { return [] }
      return line.pieces(linking: card.linked).map(\.text)
    }
    for words in [url.absoluteString, "x.org/t/\(code)/", code] {
      #expect(try reads(words) == ["Buy milk"])
    }
    #expect(try reads("the shopping") == ["the shopping"])
    let list = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    // The core's code: the last 8 digits of the id in Base62.
    var bits = try #require(UInt128(list.id.replacing("-", with: ""), radix: 16))
    var short = ""
    for _ in 0..<8 {
      short = "\(Array("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz")[Int(bits % 62)])\(short)"
      bits /= 62
    }
    let there = try #require(URL(string: "https://x.org/l/\(short)"))
    #expect(await s.target(of: there) == .leads(LinkTarget(.inbox)))
    // The task over its list, and the comment it's to.
    #expect(await s.target(of: url) == .leads(LinkTarget(.inbox, task: milk)))
    let comment = try #require(URL(string: "\(url.absoluteString)#c-AbCd1234"))
    #expect(await s.target(of: comment) == .leads(LinkTarget(.inbox, task: milk, comment: "AbCd1234")))
    #expect(await s.target(of: try #require(URL(string: "https://x.org/t/00000000"))) == .unknown)
    s.sayLinkUnknown()
    #expect(s.undoable?.kind == "linkUnknown")
    #expect(s.undoable?.canUndo == false)
  }

  // @feature:comments.links
  @Test func theDemosLinkLeadsToItsComment() async throws {
    let s = try await started()
    let url = try #require(await s.demoCommentLink())
    guard case .leads(let to) = await s.target(of: url) else { return #expect(Bool(false), "\(url)") }
    let card = try await screen(s, .task(try #require(to.task)), as: TaskCard.self)
    #expect(card.comments.first { $0.code == to.comment }?.body == "We meet at the north gate")
  }

  // @feature:views.url-links
  @Test(arguments: [
    ("/", .inbox), ("/today", .page(.today)), ("/routines", .page(.routines)), ("/archive", .page(.archive)),
    ("/settings", .settings("")), ("/settings/tags", .settings("tags")),
    ("/settings/devices", .settings("privacy")), ("/settings/backup", .settings("data")), ("/tag/home", .tag("home")),
    ("/wontdo", nil), ("/pricing", nil),
  ] as [(String, LinkTarget.View?)])
  func aLinkLeadsToAView(_ path: String, _ view: LinkTarget.View?) async throws {
    let s = try await started()
    let answer = await s.target(of: try #require(URL(string: "https://x.org\(path)")))
    #expect(answer == view.map { .leads(LinkTarget($0)) } ?? .elsewhere)
  }

  // @feature:views.url-links
  @Test func aLinkToAnArchivedListStillHasItsNameAndIcon() async throws {
    let s = try await started()
    let id = try #require(await s.createList("Old plans"))
    s.archiveList(id)
    _ = try await screen(s, .list(id), as: ListScreen.self) { $0.archived }
    #expect(await s.hiddenList(id)?.name == "Old plans")
    #expect(await s.hiddenList("00000000-0000-4000-8000-000000000000") == nil)
  }

  // @feature:views.url-links
  @Test func whatWaitsForAFormHearsWhenItsDone() async throws {
    let s = try await started()
    let form = UUID()
    s.unsaved(form, true)
    await confirmation { told in
      withObservationTracking { #expect(s.hasUnsaved) } onChange: { told() }
      s.unsaved(form, false)
    }
    #expect(!s.hasUnsaved)
  }

  @Test func onlyTheAccountsServerHasOwnLinks() throws {
    func has(_ server: String?, _ url: String) throws -> Bool {
      OwnLinks(server.flatMap { URL(string: $0) }).has(try #require(URL(string: url)))
    }
    #expect(try has("https://x.org", "https://X.org/t/AbCd1234"))
    #expect(try has("https://x.org/", "https://x.org:443/l/AbCd1234/#c-ab"))
    #expect(try has("https://x.org", "https://x.org/today/t/AbCd1234"))
    #expect(try !has("https://x.org", "https://x.org/today"))
    #expect(try !has("https://x.org", "https://x.org/t/a-b"))
    #expect(try !has("https://x.org", "http://x.org/t/AbCd1234"))
    #expect(try !has("https://x.org", "https://x.org:8443/t/AbCd1234"))
    #expect(try !has("https://x.org", "https://evil.org/t/AbCd1234"))
    #expect(try !has("https://x.org", "https://x.org@evil.org/t/AbCd1234"))
    #expect(try !has(nil, "https://x.org/t/AbCd1234"))
  }

  @Test func aTaskIsTaggedSkippedAndGivenUp() async throws {
    let s = try await started()
    let inbox = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    await s.add("Water the plants every day #home", from: .other)
    let list = try await screen(s, .list(inbox.id), as: ListScreen.self) { !$0.parts.isEmpty }
    let id = try #require(list.parts.flatMap(\.rows).first).task.id

    let opened = try await screen(s, .tags(of: [id], "", first: nil), as: TagPicker.self) { _ in true }
    #expect(opened.first == ["home"])
    #expect(opened.rows.first?.on == true)
    let typed = try await screen(s, .tags(of: [id], "gar den", first: ["home"]), as: TagPicker.self) { _ in
      true
    }
    #expect(typed.typed == "gar-den")
    #expect(typed.canCreate)

    // The sheet shows the change while it's open: its key is the core's own.
    let finder = TagFinder([id], s.hub)
    let running = Task { await finder.run("") }
    s.tag([id], "garden", add: true)
    await until { finder.found?.rows.contains { $0.tag == "garden" && $0.on } == true }
    #expect(finder.found?.rows.contains { $0.tag == "garden" && $0.on } == true)
    #expect(finder.asked == "")
    running.cancel()

    let card = try await screen(s, .task(id), as: TaskCard.self) { $0.row.tags.count == 2 }
    #expect(Set(card.tagColors.map { Array($0.keys) } ?? []) == Set(card.row.tags))
    #expect(card.skip)
    #expect(card.wontDoAsks)
    #expect(!card.code.isEmpty)
    #expect(s.link(to: card.code) == nil, "a local task has no address")
    let was = card.when.chip?.start?.date
    s.skip([id])
    await until { s.undoable?.kind == "skipped" }
    #expect(s.undoable?.next != nil)
    let next = try await screen(s, .task(id), as: TaskCard.self) { $0.when.chip?.start?.date != was }
    #expect(!next.row.done)

    s.wontDo([id], series: true)
    let ended = try await screen(s, .task(id), as: TaskCard.self) { $0.row.done }
    #expect(ended.row.cancelled)
    #expect(!ended.wontDo)
  }

  // @feature:tasks.selection
  @Test func severalTasksAreChangedAtOnce() async throws {
    let s = try await started()
    let inbox = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    for title in ["One #home", "Two", "Three"] { await s.add(title, from: .other) }
    func rows() async throws -> [TaskRow] {
      try await screen(s, .list(inbox.id), as: ListScreen.self) { _ in true }.parts.flatMap(\.rows)
        .map(\.task)
    }
    let all = try await screen(s, .list(inbox.id), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).count == 3
    }.parts.flatMap(\.rows).map(\.task)
    let one = try #require(all.first { $0.title == "One" }).id
    let two = try #require(all.first { $0.title == "Two" }).id

    let picking = Picking()
    var running = Task { await picking.run(s.hub) }
    // As the page does: other tasks are another run.
    func pick(_ change: () -> Void) {
      running.cancel()
      change()
      running = Task { await picking.run(s.hub) }
    }
    pick { picking.start() }
    #expect(picking.on && picking.ids.isEmpty)
    pick { picking.toggle(one) }
    pick { picking.toggle(two) }
    await until { picking.model?.ids == [one, two] }
    let model = try #require(picking.model)
    #expect(model.ids == [one, two])
    #expect(model.listId == inbox.id)
    #expect(model.open == 2)
    #expect(!model.pinned && model.toNote && !model.toTask)
    let dates = Dates(model)
    #expect(dates.many && dates.chip == nil && dates.picker.start == nil)

    // A day for both; what's set shows on each task, not in the picker.
    let day = try #require(dates.picker.quick.first { $0.kind == "tomorrow" })
    s.when(picking.ids, .quick(day.date, evening: false))
    for id in picking.ids {
      let card = try await screen(s, .task(id), as: TaskCard.self) { $0.when.chip != nil }
      #expect(card.when.chip?.start?.date == day.date)
    }

    // A tag that some have is on for some, and a tap gives it to the others.
    let tags = try await screen(
      s, .tags(of: picking.ids, "", first: nil, many: true), as: TagPicker.self) { _ in true }
    #expect(tags.rows.first { $0.tag == "home" }?.trail == "1/2")
    #expect(tags.rows.first { $0.tag == "home" }?.add == true)

    s.pin(picking.ids)
    await until { picking.model?.pinned == true }
    #expect(picking.model?.pinned == true)
    s.convert(picking.ids, toNote: true)
    await until { picking.model?.toTask == true }
    #expect(picking.model?.toNote == false)
    #expect(s.undoable?.kind == "kinded")
    #expect(s.undoable?.into == "note")

    // One gone isn't selected any more; with the last one gone, it's over.
    pick { s.trash([one]) }
    await until { picking.ids == [two] }
    #expect(picking.ids == [two])
    pick { s.trash([two]) }
    await until { !picking.on }
    #expect(!picking.on)
    #expect(try await rows().map(\.title) == ["Three"])
    running.cancel()
  }

  // @feature:sections.manage
  @Test func aFoldedSectionStaysFoldedAndTakesADrop() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    for title in ["One", "Two"] { await s.add(title, from: .list(home)) }
    s.addSection(to: home, name: "Later")
    var at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 3 }
    let part = try #require(at.lines.last).part
    let (drop, _) = try #require(at.dropping(0, before: 3, of: at.lines))
    s.drop(drop, in: home)
    at = try await screen(s, .list(home), as: ListScreen.self) {
      page($0.lines) == ["Two", "# Later", "One"]
    }

    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    let list = Listing(home, s.hub, kept: kept)
    list.fold(part)
    list.showsDone = true
    #expect(Listing(home, s.hub, kept: kept).folded == [part])
    #expect(Listing(home, s.hub, kept: kept).showsDone)
    #expect(Listing("another", s.hub, kept: kept).folded.isEmpty)

    let lines = at.lines(folded: list.folded)
    #expect(page(lines) == ["Two", "# Later"])
    #expect(lines.last?.folded == true && lines.last?.count == 1)
    // Onto its heading: at its end, and out of sight at once.
    let (onto, then) = try #require(at.dropping(0, before: 2, of: lines))
    #expect(onto.part == part && onto.place == .end)
    #expect(page(then) == ["# Later"])
    s.drop(onto, in: home)
    at = try await screen(s, .list(home), as: ListScreen.self) {
      page($0.lines) == ["# Later", "One", "Two"]
    }
    #expect(page(at.lines) == ["# Later", "One", "Two"])
    list.fold(part)
    #expect(Listing(home, s.hub, kept: kept).folded.isEmpty)
  }

  // @feature:tasks.drag-reorder
  @Test func whatCantBeMovedStays() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    for title in ["One", "Two"] { await s.add(title, from: .list(home)) }
    let at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 2 }
    let shown = at.lines + [.end]
    // By hand it goes anywhere, also below the empty room at the end.
    for to in [2, 3] {
      let (drop, then) = at.letGo(0, before: to, of: shown)
      #expect(drop?.place == .end)
      #expect(then.map(\.id) == [shown[1].id, shown[0].id, shown[2].id])
    }
    // The empty room is no task: the page has it where it was let go, and nothing else happens.
    let (none, then) = at.letGo(2, before: 0, of: shown)
    #expect(none == nil)
    #expect(then == [shown[2], shown[0], shown[1]])
    // Until it's back, a task still goes where the finger says.
    #expect(at.letGo(1, before: 3, of: then).0 == at.letGo(0, before: 3, of: shown).0)
    #expect(at.letGo(3, before: 0, of: shown) == (nil, shown))
    #expect(at.letGo(0, before: 4, of: shown) == (nil, shown))

    // Sorted by title there's no other place in its section.
    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    let list = Listing(home, s.hub, kept: kept)
    let first = Task { await list.run() }
    await until { list.shown.model != nil }
    list.choose("sort", "title")
    first.cancel()
    await first.value
    let run = Task { await list.run() }
    defer { run.cancel() }
    await until { list.shown.model?.options.sort == "title" }
    let sorted = try #require(list.shown.model)
    #expect(sorted.options.sort == "title")
    let rows = sorted.lines + [.end]
    let (stays, moved) = sorted.letGo(0, before: 2, of: rows)
    #expect(stays == nil)
    #expect(moved == [rows[1], rows[0], rows[2]])
  }

  // @feature:tasks.add-drag-plus
  @Test func thePlusAddsWhereItsLetGoInAList() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    for title in ["One", "Two"] { await s.add(title, from: .list(home)) }
    s.addSection(to: home, name: "Later")
    var at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 3 }
    #expect(page(at.lines) == ["One", "Two", "# Later"])

    // Between the two, above both, and under a heading with nothing in it.
    await s.add("Between", from: at.adding(before: 1, of: at.lines))
    await s.add("First", from: at.adding(before: 0, of: at.lines))
    await s.add("Then", from: at.adding(before: 3, of: at.lines))
    // Above a heading: at the end of what's before it.
    await s.add("Last", from: at.adding(before: 2, of: at.lines))
    at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 7 }
    #expect(page(at.lines) == ["First", "One", "Between", "Two", "Last", "# Later", "Then"])

    // Onto a folded section: at its end.
    let part = try #require(at.lines.last).part
    let folded = at.lines(folded: [part])
    await s.add("Out of sight", from: at.adding(before: folded.count, of: folded))
    at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 8 }
    #expect(page(at.lines).suffix(3) == ["# Later", "Then", "Out of sight"])

    // Among the pinned ones: pinned.
    s.pin([try #require(at.lines.first?.row).task.id])
    at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.first?.head?.kind == "pinned" }
    await s.add("Pinned too", from: at.adding(before: 2, of: at.lines))
    at = try await screen(s, .list(home), as: ListScreen.self) { $0.parts[0].rows.count == 2 }
    // Pinned at the same moment here, as the clock stands still: in either order.
    #expect(Set(at.parts[0].rows.map(\.task.title)) == ["First", "Pinned too"])
  }

  @Test func thePlusAddsWhatAGroupHasInCommon() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    await s.add("Soon !high", from: .list(home))
    await s.add("Tomorrow's tomorrow", from: .list(home))
    let plain = try await screen(s, .list(home), as: ListScreen.self) { $0.parts.count == 1 }
    guard case .object(var view) = plain.options.view else {
      Issue.record("no view options")
      return
    }
    view["group"] = "priority"
    var look = ListLook()
    look.view = .object(view)
    let list = try await screen(s, .list(home, look), as: ListScreen.self) { $0.parts.count == 2 }
    #expect(list.parts[0].rows.map(\.task.title) == ["Soon"])
    await s.add("As soon", from: list.adding(before: 2, of: list.lines))
    let sorted = try await screen(s, .list(home, look), as: ListScreen.self) {
      $0.parts[0].rows.count == 2
    }
    #expect(sorted.parts[0].rows.map(\.task.priority) == [3, 3])

    // Today's evening, and its overdue ones: today.
    await s.add("Tonight", from: AddedFrom.today.dropped(before: 0, of: [], in: .evening))
    let today = try await screen(s, .view("today", ListLook()), as: Today.self) {
      !$0.evening.isEmpty
    }
    #expect(today.evening.map(\.title) == ["Tonight"])
  }

  // @feature:keys.new-task
  @Test func aNewTaskGoesRightBelowTheOpenOne() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    for title in ["One", "Two"] { await s.add(title, from: .list(home)) }
    var at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 2 }
    let one = try #require(at.lines.first?.row).task.id
    await s.add("Between", from: try #require(at.adding(below: one, folded: [])))
    at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 3 }
    #expect(page(at.lines) == ["One", "Between", "Two"])
    #expect(at.adding(below: "gone", folded: []) == nil)

    // On a list's board, in the same column.
    let board = try await screen(s, .board(home, ListLook()), as: Board.self) {
      $0.columns.contains { $0.cards.count == 3 }
    }
    await s.add("On the board", from: try #require(board.adding(below: one)))
    at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 4 }
    #expect(page(at.lines) == ["One", "On the board", "Between", "Two"])

    // Today's evening: in the evening too.
    await s.add("Tonight", from: AddedFrom.today.dropped(before: 0, of: [], in: .evening))
    var today = try await screen(s, .view("today", ListLook()), as: Today.self) { !$0.evening.isEmpty }
    let tonight = try #require(today.evening.first).id
    await s.add("Also", from: try #require(today.adding(below: tonight)))
    today = try await screen(s, .view("today", ListLook()), as: Today.self) { $0.evening.count == 2 }
    #expect(Set(today.evening.map(\.title)) == ["Tonight", "Also"])
    #expect(today.adding(below: one) == nil)
  }

  // @feature:tasks.add-again
  @Test func tasksAddedOneAfterTheOtherBelowOneKeepTheirOrder() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    for title in ["One", "Two"] { await s.add(title, from: .list(home)) }
    var at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 2 }
    let last = try #require(at.lines.last?.row).task.id
    var spot = try #require(at.adding(below: last, folded: []))
    for title in ["Three", "Four"] {
      spot = spot.next(after: try #require(await s.add(title, from: spot)))
    }
    at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 4 }
    #expect(page(at.lines) == ["One", "Two", "Three", "Four"])
    // Above a task they do by themselves.
    let above = at.adding(before: 0, of: at.lines)
    #expect(above.next(after: "x") == above)
    #expect(AddedFrom.today.next(after: "x") == .today)
  }

  @Test func thePlusLetGoOnTheHoursTakesTheNearestQuarter() async throws {
    let s = try await started()
    await s.add("Call", from: .calendar(date: "2026-11-11", minute: 10 * 60 + 40, quarter: true))
    let days = try await screen(
      s, .page(.calendarDays(from: "2026-11-11", count: 1)), as: CalendarDays.self
    ) { $0.days.first?.blocks.isEmpty == false }
    #expect(days.days.first?.blocks.first?.start == 10 * 60 + 45)
  }

  @Test func theCompletedPagesKeySaysOnlyWhatIsSo() {
    #expect(ScreenKey.completed().json == ["screen": "completed"])
    #expect(
      ScreenKey.completed(wontdo: true, folded: ["2026-12-24"], limit: 400).json
        == ["screen": "completed", "wontdo": true, "folded": ["2026-12-24"], "limit": 400])
  }

  // @feature:history.completed
  @Test func whatWasDoneIsOnTheCompletedPage() async throws {
    let s = try await started()
    let inbox = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    for title in ["Done one", "Not doing"] { await s.add(title, from: .other) }
    let rows = try await screen(s, .list(inbox.id), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).count == 2
    }.parts.flatMap(\.rows).map(\.task)
    let done = try #require(rows.first { $0.title == "Done one" }).id
    let not = try #require(rows.first { $0.title == "Not doing" }).id

    let page = CompletedList(s.hub)
    var running = Task { await page.run() }
    defer { running.cancel() }
    // As the page does: another look is another run.
    func turn(_ change: () -> Void) {
      running.cancel()
      change()
      running = Task { await page.run() }
    }
    await until { page.shown != nil }
    #expect(try #require(page.shown).days.isEmpty)
    #expect(page.shown?.hasWontdo != true)

    s.complete([done])
    s.wontDo([not])
    await until { page.shown?.hasWontdo == true && page.shown?.days.isEmpty == false }
    let day = try #require(page.shown?.days.first)
    #expect(day.days == 0 && day.count == 1)
    #expect(day.rows.map(\.id) == [done])

    turn { page.fold(day.day) }
    await until { page.shown?.days.first?.folded == true }
    #expect(page.shown?.days.first?.rows.isEmpty == true)
    #expect(page.shown?.days.first?.count == 1)

    turn { page.show(wontdo: true) }
    await until { page.shown?.wontdo == true }
    #expect(page.shown?.days.first?.rows.map(\.id) == [not])

    turn { page.show(wontdo: false) }
    await until { page.shown?.days.first?.rows.map(\.id) == [done] }
    s.reopen([done])
    await until { page.shown?.days.isEmpty == true }
    #expect(page.shown?.days.isEmpty == true)
  }

  // @feature:history.archive
  // @feature:lists.archive
  @Test func anArchivedListComesBack() async throws {
    let s = try await started()
    let id = try #require(await s.createList("Old plans"))
    s.archiveList(id)
    let bin = try await screen(s, .archive, as: Bin.self) { !$0.isEmpty }
    #expect(bin.lists.map(\.name) == ["Old plans"])
    s.archiveList(id, false)
    #expect(try await screen(s, .archive, as: Bin.self) { $0.isEmpty }.isEmpty)
    let browse = try await screen(s, .browse, as: Browse.self) {
      $0.areas.contains { $0.lists.contains { $0.id == id } }
    }
    #expect(browse.areas.contains { $0.lists.contains { $0.id == id } })
  }

  // @feature:history.trash-note
  /// Opened again from Activity, say: its card is there and says where the task is.
  @Test func aTrashedTasksCardSaysSoUntilItsRestored() async throws {
    let s = try await started()
    let inbox = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    await s.add("Call the vet", from: .other)
    let id = try #require(
      try await screen(s, .list(inbox.id), as: ListScreen.self) { !$0.parts.flatMap(\.rows).isEmpty }
        .parts.flatMap(\.rows).first?.task.id)
    #expect(try await screen(s, .task(id), as: TaskCard.self).trashed != true)
    s.trash([id])
    let gone = try await screen(s, .task(id), as: TaskCard.self) { $0.trashed == true }
    #expect(gone.row.title == "Call the vet")
    s.restore(task: id)
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.trashed != true }
    let back = try await screen(s, .list(inbox.id), as: ListScreen.self) {
      !$0.parts.flatMap(\.rows).isEmpty
    }
    #expect(back.parts.flatMap(\.rows).map(\.task.id) == [id])
  }

  /// Its list is deleted: it goes to the Inbox, which is said, and Undo puts it in the trash there.
  // @feature:history.trash
  @Test func aTaskRestoredFromADeletedListGoesToTheInbox() async throws {
    let s = try await started()
    let inbox = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    let list = try #require(await s.createList("Old plans"))
    await s.add("Call the vet", from: .list(list))
    let id = try #require(
      try await screen(s, .list(list), as: ListScreen.self) { !$0.parts.flatMap(\.rows).isEmpty }
        .parts.flatMap(\.rows).first?.task.id)
    s.trash([id])
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.trashed == true }
    s.trashList(list)
    _ = try await screen(s, .trash, as: Bin.self) { $0.lists.count == 1 }
    s.restore(task: id)
    await until { s.undoable?.kind == "restoredToInbox" }
    let said = try #require(s.undoable)
    let there = try #require(said.restored)
    #expect(said.canUndo)
    #expect(there != id)
    let back = try await screen(s, .list(inbox.id), as: ListScreen.self) {
      !$0.parts.flatMap(\.rows).isEmpty
    }
    #expect(back.parts.flatMap(\.rows).map(\.task.id) == [there])
    let bin = try await screen(s, .trash, as: Bin.self) { $0.lists.count == 1 }
    #expect(bin.lists.map(\.id) == [list])
    s.undo(said)
    _ = try await screen(s, .task(there), as: TaskCard.self) { $0.trashed == true }
  }

  /// Its card, opened from Activity, still offers Restore while the Undo of "Delete forever" is there.
  // @feature:history.trash
  // @feature:history.trash-note
  @Test func aTaskRestoredBeforeItsDeletedForGoodStays() async throws {
    let s = try await started()
    let inbox = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    await s.add("Call the vet", from: .other)
    let id = try #require(
      try await screen(s, .list(inbox.id), as: ListScreen.self) { !$0.parts.flatMap(\.rows).isEmpty }
        .parts.flatMap(\.rows).first?.task.id)
    s.trash([id])
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.trashed == true }
    s.purge(task: id)
    let undo = try #require(s.undoable)
    #expect(s.purging == [id])
    s.restore(task: id)
    #expect(s.undoable?.purge == nil)
    s.forget(undo)
    await until { s.purging.isEmpty }
    #expect(s.purging.isEmpty)
    try await Task.sleep(for: .milliseconds(300))
    let left = try await screen(s, .list(inbox.id), as: ListScreen.self) {
      !$0.parts.flatMap(\.rows).isEmpty
    }
    #expect(left.parts.flatMap(\.rows).map(\.task.id) == [id])
    #expect(try await screen(s, .task(id), as: TaskCard.self).trashed != true)
  }

  // @feature:reminders.default
  @Test func aTaskWithATimeGetsTheDefaultReminder() async throws {
    let s = try await started()
    for (minutes, bell) in [(JSON.int(10), true), (JSON.null, false)] {
      s.set(["defaultReminder": minutes])
      try await Task.sleep(for: .milliseconds(200))
      let id = try #require(await s.add("Call the vet tomorrow 15:00", from: .other))
      let card = try await screen(s, .task(id), as: TaskCard.self) { $0.row.title == "Call the vet" }
      #expect(card.when.chip?.bell == bell)
    }
  }

  /// Its list's "Delete forever" would take it along.
  // @feature:history.trash
  // @feature:history.trash-note
  // @feature:lists.delete
  @Test func aTaskRestoredBeforeItsListIsDeletedForGoodStays() async throws {
    let s = try await started()
    let list = try #require(await s.createList("Old plans"))
    let inbox = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    await s.add("Call the vet", from: .other)
    func only(_ list: String) async throws -> String {
      try #require(
        try await screen(s, .list(list), as: ListScreen.self) { !$0.parts.flatMap(\.rows).isEmpty }
          .parts.flatMap(\.rows).first?.task.id)
    }
    s.move([try await only(inbox.id)], to: list)
    // Moved, it's another record.
    let id = try await only(list)
    s.trash([id])
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.trashed == true }
    s.trashList(list)
    _ = try await screen(s, .trash, as: Bin.self) { $0.lists.count == 1 }
    s.purge(list: list)
    let undo = try #require(s.undoable)
    #expect(s.purging == [list])
    let card = try await screen(s, .task(id), as: TaskCard.self)
    s.restore(task: id, in: card.row.listId)
    #expect(s.undoable?.purge == nil)
    s.forget(undo)
    await until { s.purging.isEmpty }
    try await Task.sleep(for: .milliseconds(300))
    // The list stays in the trash; the task is in the Inbox, which makes it another record.
    #expect(try await screen(s, .trash, as: Bin.self).lists.map(\.id) == [list])
    let there = try await only(inbox.id)
    #expect(there != id)
    #expect(try await screen(s, .task(there), as: TaskCard.self).row.title == "Call the vet")
    // It stays there, also when the list comes back.
    s.restore(list: list)
    _ = try await screen(s, .trash, as: Bin.self) { $0.lists.isEmpty }
    #expect(try await only(inbox.id) == there)
    #expect(try await screen(s, .list(list), as: ListScreen.self).parts.flatMap(\.rows).isEmpty)
  }

  // @feature:history.trash
  // @feature:lists.delete
  @Test func theTrashGivesBackAndDeletesForGood() async throws {
    let s = try await started()
    let inbox = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    let list = try #require(await s.createList("Old plans"))
    for title in ["Keep", "Lose"] { await s.add(title, from: .other) }
    let rows = try await screen(s, .list(inbox.id), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).count == 2
    }.parts.flatMap(\.rows).map(\.task)
    let keep = try #require(rows.first { $0.title == "Keep" }).id
    let lose = try #require(rows.first { $0.title == "Lose" }).id
    s.trash([keep, lose])
    s.trashList(list)
    let bin = try await screen(s, .trash, as: Bin.self) {
      $0.lists.count == 1 && $0.tasks?.count == 2
    }
    #expect(bin.lists.first?.owned == true)
    #expect(bin.tasks?.allSatisfy { $0.canPurge == true && $0.daysLeft > 1 } == true)
    #expect(bin.keepDays != nil)

    s.restore(task: keep)
    s.restore(list: list)
    let left = try await screen(s, .trash, as: Bin.self) {
      $0.lists.isEmpty && $0.tasks?.count == 1
    }
    #expect(left.lists.isEmpty)
    #expect(left.tasks?.map(\.id) == [lose])

    // Only out of sight while there's an Undo; it brings it back.
    s.purge(task: lose)
    #expect(s.purging == [lose])
    s.undo(try #require(s.undoable))
    #expect(s.purging.isEmpty && s.undoable == nil)
    try await Task.sleep(for: .milliseconds(300))
    #expect(try await screen(s, .trash, as: Bin.self).tasks?.map(\.id) == [lose])

    // The list's goes when the task's takes its place, the task's when its toast does.
    s.trashList(list)
    _ = try await screen(s, .trash, as: Bin.self) { $0.lists.count == 1 }
    s.purge(list: list)
    s.purge(task: lose)
    #expect(s.purging == [list, lose])
    #expect(s.undoable?.kind == "taskPurged")
    s.forget(try #require(s.undoable))
    let gone = try await screen(s, .trash, as: Bin.self) { $0.isEmpty }
    #expect(gone.isEmpty)
    await until { s.purging.isEmpty }
    #expect(s.purging.isEmpty)
  }

  // @feature:tags.filter
  @Test func aPageShowsOnlyTheTagsChosen() async throws {
    let s = try await started()
    await s.add("Call the plumber today #home", from: .other)
    await s.add("Send the invoice today #work", from: .other)
    let page = Listing(
      today: s.hub, kept: try #require(UserDefaults(suiteName: UUID().uuidString)))
    let rows = { page.shown.model?.groups.flatMap(\.rows).map(\.title) ?? [] }
    var running = Task { await page.run() }
    await until { rows().count == 2 }
    #expect(page.shown.model?.filters.tags.map(\.tag) == ["home", "work"])
    #expect(page.shown.model?.filters.chosen == nil)

    // As the page does: a new choice is a new run.
    func filter(_ edit: (inout ListFilter) -> Void) {
      running.cancel()
      edit(&page.filter)
      running = Task { await page.run() }
    }
    filter { $0.tap("home") }
    await until { rows() == ["Call the plumber"] }
    #expect(rows() == ["Call the plumber"])
    #expect(page.shown.model?.filters.chosen?.tag.pick == .only)

    // Added while it's filtered, it stays in sight; a change on the page still arrives.
    let id = try #require(await s.add("Buy milk today", from: .other))
    filter { $0.keep(id) }
    await until { rows().count == 2 }
    #expect(rows().contains("Buy milk"))
    await s.add("Fix the tap today #home", from: .other)
    await until { rows().count == 3 }
    #expect(rows().contains("Fix the tap"))

    filter { $0.tap("home") }
    await until { rows().sorted() == ["Buy milk", "Send the invoice"] }
    #expect(rows().sorted() == ["Buy milk", "Send the invoice"])
    filter { $0.tap("home") }
    await until { rows().count == 4 }
    #expect(page.filter == ListFilter())
    #expect(!page.narrowed)
    running.cancel()
  }

  // @feature:views.kind-filter
  @Test func aPageShowsOnlyTheKindsChosen() async throws {
    let s = try await started()
    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    let home = try #require(await s.createList("Home"))
    await s.add("Mop", from: .list(home))
    let page = Listing(home, s.hub, kept: kept)
    var running = Task { await page.run() }
    defer { running.cancel() }
    var titles: [String] { page.shown.model?.parts.flatMap(\.rows).map(\.task.title) ?? [] }
    var offers: ListFilters? { page.shown.model?.filters }
    func filter(_ edit: (inout ListFilter) -> Void) {
      running.cancel()
      edit(&page.filter)
      running = Task { await page.run() }
    }
    // One kind: nothing to choose.
    await until { titles == ["Mop"] }
    #expect(offers?.any == false)

    await s.add("Recipe", from: .list(home), note: true)
    let editor = RoutineEditor(s)
    editor.start(list: home)
    editor.name = "Water the plants"
    _ = try #require(await editor.save())
    await until { offers?.kinds.count == 3 }
    #expect(offers?.kinds.map(\.kind) == ["task", "note", "habit"])
    #expect(offers?.kinds.map(\.count) == [1, 1, 1])
    // @feature:board.habits-column
    let board = try await screen(s, .board(home), as: Board.self) { !$0.routines.isEmpty }
    #expect(board.routines.map(\.name) == ["Water the plants"])
    #expect(offers?.kindsChip == nil)
    let kinds = offers?.kinds.map(\.kind) ?? []

    filter { $0.focus(kind: "note", of: kinds) }
    await until { titles == ["Recipe"] }
    #expect(offers?.kindsChip == .only("note"))
    #expect(page.shown.model?.routines.isEmpty == true)
    #expect(page.filter.isOnly("note", of: kinds))
    filter { $0.focus(kind: "note", of: kinds) }
    await until { titles.count == 2 }
    #expect(page.filter == ListFilter())

    filter { $0.toggle(kind: "habit") }
    await until { offers?.kindsChip != nil }
    #expect(offers?.kindsChip == .not(["habit"]))
    #expect(titles.count == 2 && page.shown.model?.routines.isEmpty == true)
    #expect(
      try await screen(s, .board(home, page.look), as: Board.self).routines.isEmpty)
    filter {
      $0.toggle(kind: "task")
      $0.toggle(kind: "note")
    }
    await until { titles.isEmpty }
    #expect(offers?.kindsChip == .nothing)
    filter { $0.clear() }
    await until { titles.count == 2 }
    #expect(offers?.kindsChip == nil && page.shown.model?.routines.count == 1)
  }

  // @feature:views.page-filter
  @Test func aPageShowsOnlyWhatMatchesTheWordsTyped() async throws {
    let s = try await started()
    await s.add("Call the plumber today #home", from: .other)
    await s.add("Send the invoice today #work", from: .other)
    let page = Listing(
      today: s.hub, kept: try #require(UserDefaults(suiteName: UUID().uuidString)))
    let rows = { page.shown.model?.groups.flatMap(\.rows).map(\.title) ?? [] }
    var running = Task { await page.run() }
    await until { rows().count == 2 }

    func filter(_ edit: (inout ListFilter) -> Void) {
      running.cancel()
      edit(&page.filter)
      running = Task { await page.run() }
    }
    filter { $0.find("  ") }
    #expect(!page.filter.on)
    filter { $0.find("plu call") }
    await until { rows() == ["Call the plumber"] }
    #expect(rows() == ["Call the plumber"])
    #expect(page.narrowed)

    // With a tag on as well both have to match; Reset leaves what's typed.
    filter { $0.tap("work") }
    await until { rows().isEmpty }
    #expect(rows().isEmpty)
    filter { $0.clear() }
    await until { rows() == ["Call the plumber"] }
    #expect(page.filter.query == "plu call")

    filter { $0.find("") }
    await until { rows().count == 2 }
    #expect(rows().count == 2)
    #expect(!page.narrowed)
    running.cancel()
  }

  // @feature:lists.progress
  @Test func aListsProgressAndThePagesColoursAreRead() async throws {
    let s = try await started()
    await s.add("Water the plants", from: .other)
    let before = try await screen(s, .settings, as: Settings.self)
    #expect(!before.prefs.showProgress)
    #expect(before.prefs.lightBackground == "white" && before.prefs.darkBackground == "ash")

    s.set(["showProgress": true, "lightBackground": "ivory", "darkBackground": "graphite"])
    let after = try await screen(s, .settings, as: Settings.self) { $0.prefs.showProgress }
    #expect(after.prefs.lightBackground == "ivory" && after.prefs.darkBackground == "graphite")

    let browse = try await screen(s, .browse, as: Browse.self)
    let lists = browse.areas.flatMap(\.lists).map(\.id)
    let progress = try await screen(s, .listProgress, as: ListProgress.self)
    #expect(Set(progress.lists.keys) == Set(lists))
  }

  @Test func theSettingsAndTheTagsChange() async throws {
    let s = try await started()
    await s.add("Call the plumber #home", from: .other)
    let first = try await screen(s, .settings, as: Settings.self) { !$0.tags.isEmpty }
    #expect(first.timeFormat == "auto")
    #expect(first.prefs.showCounts)
    #expect(first.reminderWords.choices.count == first.notify.reminders.count)
    #expect(first.tags.map(\.tag) == ["home"])
    #expect(first.tags.first?.picked == false)

    s.set(["timeFormat": "24", "dateFormat": "ymd", "weekStart": "sun", "showCounts": false, "defaultReminder": nil])
    let second = try await screen(s, .settings, as: Settings.self) { $0.timeFormat == "24" }
    #expect(second.dateFormat == "ymd")
    #expect(second.weekStart == "sun")
    #expect(!second.prefs.showCounts)
    #expect(second.notify.reminder == nil)

    s.colorTag("home", "green")
    s.renameTag("home", to: "house")
    let third = try await screen(s, .settings, as: Settings.self) { $0.tags.first?.tag == "house" }
    #expect(third.tags.count == 1)
    #expect(third.tags.first?.open == 1)
    #expect(third.tags.first?.color == "green")

    s.removeTag("house")
    _ = try await screen(s, .settings, as: Settings.self) { $0.tags.isEmpty }
  }

  // @feature:settings.swipe-actions
  // @feature:tasks.swipe-actions
  @Test func whatASwipeDoesIsChosen() async throws {
    let s = try await started()
    let first = try await screen(s, .settings, as: Settings.self)
    #expect(first.swipeOptions.contains(first.prefs.swipeRight))
    s.set(["swipeRight": "tomorrow", "swipeLeft": "delete"])
    let second = try await screen(s, .settings, as: Settings.self) {
      $0.prefs.swipeRight == "tomorrow"
    }
    #expect(second.swipes["task"]?.right == "tomorrow" && second.swipes["task"]?.left == "delete")
    // A note has no date.
    #expect(second.swipes["note"]?.right == "none" && second.swipes["note"]?.left == "delete")

    let id = try #require(await s.add("Water the plants today 17:30", from: .other))
    let before = try await screen(s, .task(id), as: TaskCard.self)
    s.start([id], in: 1)
    let after = try await screen(s, .task(id), as: TaskCard.self) { $0.when.chip?.start != before.when.chip?.start }
    #expect(after.when.chip?.start?.time == "17:30")
  }

  // @feature:tasks.detail-actions
  @Test func aTasksButtonsAreChosen() async throws {
    let s = try await started()
    let first = try await screen(s, .settings, as: Settings.self)
    #expect(first.detailShown == ["due", "checklist"])
    #expect(first.detailOptions.count == 14 && Set(first.detailOptions).isSuperset(of: first.detailShown))
    // In the row's order, not the one they're picked in.
    s.show(detailAction: "pin", true)
    s.show(detailAction: "priority", true)
    s.show(detailAction: "checklist", false)
    let then = try await screen(s, .settings, as: Settings.self) { !$0.detailShown.contains("checklist") }
    #expect(then.detailShown == ["due", "priority", "pin"])
  }

  @Test func thePlanningHoursAndTheStreakChange() async throws {
    let s = try await started()
    let first = try await screen(s, .settings, as: Settings.self)
    #expect(first.prefs.planHours.count == 7)
    #expect(first.sections.contains(.init(id: "appearance", group: "app")))
    #expect(first.notify.streaks.contains(nil))

    s.set(["planHours": first.prefs.planned(3, nil), "streakReminder": "off"])
    let second = try await screen(s, .settings, as: Settings.self) { $0.prefs.planHours[3] == nil }
    #expect(second.prefs.planHours[2] == first.prefs.planHours[2])
    #expect(second.notify.streak == nil)
    s.set(["planHours": second.prefs.planned(3, .init(from: "09:30", to: "24:00"))])
    let third = try await screen(s, .settings, as: Settings.self) { $0.prefs.planHours[3] != nil }
    #expect(third.prefs.planHours[3] == .init(from: "09:30", to: "24:00"))
    #expect(Settings.Prefs.planTimes.first == "00:00")
    #expect(Settings.Prefs.planTimes.contains("09:30"))
    #expect(Settings.Prefs.planTimes.last == "24:00")
  }

  // @feature:settings.local-delete
  @Test func everythingOfALocalProfileCanBeDeleted() async throws {
    let keys = MemoryKeys()
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    let s = Session(keys: keys, folder: folder)
    await s.start()
    await s.startLocal()
    #expect(s.phase == .open)
    #expect(await s.deleteAccount(password: "x", lists: []) == "local")
    #expect(await s.deleteLocal() == nil)
    #expect(s.phase == .welcome)
    #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path).isEmpty)
    #expect(keys.read("profile") == nil)
    // It can be begun again at once.
    await s.startLocal()
    #expect(s.phase == .open)
  }

  // @feature:sync.limits
  // @feature:sync.update-required
  @Test func aLimitStandsUntilASyncGetsThrough() {
    #expect(SyncLimit.next(nil, status: "error", code: "storage_full") == .storage)
    #expect(SyncLimit.next(nil, status: "error", code: "too_many_lists") == .lists)
    #expect(SyncLimit.next(nil, status: "error", code: "update") == .update)
    #expect(SyncLimit.next(nil, status: "error", code: "http_500") == nil)
    #expect(SyncLimit.next(.writes, status: "syncing", code: nil) == .writes)
    #expect(SyncLimit.next(.writes, status: "offline", code: nil) == .writes)
    #expect(SyncLimit.next(.writes, status: "error", code: "http_500") == .writes)
    // What it left out again is told only after its status.
    #expect(SyncLimit.next(.writes, status: "idle", code: nil) == .writes)
  }

  // @feature:sync.limits
  @Test func aClosedLimitShowsAgainOnlyForAnotherOne() async throws {
    let s = try await started()
    s.noted(.leftOut("storage_full"))
    #expect(s.syncNotice == .storage)
    s.closeSyncNotice()
    #expect(s.syncNotice == nil)
    // The next sync runs into it too; Settings goes on saying so.
    s.noted(.leftOut("storage_full"))
    #expect(s.syncNotice == nil)
    #expect(s.syncLimit == .storage)
    s.noted(.leftOut("too_many_lists"))
    #expect(s.syncNotice == .lists)
  }

  /// Over the internet, anyone on the way could read a login.
  @Test func plainHttpOnlyReachesTheOwnNetwork() throws {
    for own in [
      "https://example.com", "http://localhost:8080", "http://127.0.0.1", "http://10.1.2.3",
      "http://172.16.0.1", "http://172.31.0.1", "http://192.168.7.25:8080", "http://169.254.1.1",
      "http://100.64.0.1", "http://[::1]:8080", "http://[fd12::1]", "http://[fe80::1]",
      "http://nas.local", "http://nas", "HTTP://NAS",
    ] { #expect(Http.allowed(try #require(URL(string: own))), "\(own)") }
    for far in [
      "http://example.com", "http://8.8.8.8", "http://172.32.0.1", "http://192.169.1.1",
      "http://100.128.0.1", "http://[2001:db8::1]", "http://[::ffff:8.8.8.8]", "http://134744072",
      "http://0x08080808", "http://010.0.0.1", "http://local.example.com", "http://nas.local.",
      "ftp://localhost", "http://8.2056",
    ] { #expect(!Http.allowed(try #require(URL(string: far))), "\(far)") }
  }

  @Test func aServerSaysWhatItOffers() throws {
    #expect(
      ServerOffer.read(try JSON(text: #"{"signup":true,"reset":true}"#))
        == ServerOffer(signUp: true, inviteOnly: false, reset: true))
    #expect(
      ServerOffer.read(try JSON(text: #"{"signup":false,"inviteOnly":true}"#))
        == ServerOffer(signUp: false, inviteOnly: true, reset: false))
    #expect(ServerOffer.read(try JSON(text: #"{"hello":1}"#)) == nil)
  }

  @Test func settingsAreFoundByTheAppsWords() async throws {
    let s = try await started()
    let finder = SettingsFinder(s.hub)
    let words = SettingsWords(
      settings: ["settings_theme": "Thema"],
      pages: ["appearance": .init(name: "Darstellung", about: ""), "tags": .init(name: "Tags", about: "Farbe")])
    // Without its page a setting isn't found; with it, the same text finds it.
    let early = Task { await finder.run("thema", .init(settings: words.settings, pages: [:])) }
    await until { finder.found != nil }
    early.cancel()
    #expect(finder.found?.hits == [])
    let running = Task { await finder.run("thema", words) }
    await until { finder.found?.hits.isEmpty == false }
    running.cancel()
    #expect(finder.found?.hits == [.init(section: "appearance", title: "Thema", setting: true)])
    let other = Task { await finder.run("farbe", words) }
    await until { finder.found?.query == "farbe" }
    other.cancel()
    #expect(finder.found?.hits.map(\.section) == ["tags"])
    await finder.run(" ", words)
    #expect(finder.found == nil)
  }

  @Test func aKeyThatDoesNotOpenTheStoreKeepsTheData() async throws {
    _ = try await started()
    let kept = try FileManager.default.contentsOfDirectory(atPath: folder.path).sorted()
    // The Keychain's profile replaced by another device's.
    let other = MemoryKeys()
    let s = Session(keys: other, folder: folder, clock: { Self.now })
    await s.start()
    #expect(s.phase == .failed(Session.noKey))
    var profile = try JSON(text: String(decoding: keys.read("profile")!, as: UTF8.self))
    guard case .object(var o) = profile else { return }
    o["storageKey"] = .string(Data(repeating: 7, count: 32).base64EncodedString())
    profile = .object(o)
    keys.write("profile", Data(profile.text.utf8))
    let locked = session()
    await locked.start()
    guard case .failed = locked.phase else {
      Issue.record("opened with a wrong key: \(locked.phase)")
      return
    }
    #expect(try FileManager.default.contentsOfDirectory(atPath: folder.path).sorted() == kept)
  }

  /// A backup restored to another phone: the key stayed on the old one.
  @Test func startingOverPutsAStoreWithoutItsKeyAside() async throws {
    _ = try await started()
    let s = Session(keys: MemoryKeys(), folder: folder, clock: { Self.now })
    await s.start()
    s.startOver()
    await s.startLocal()
    #expect(s.phase == .open)
    let files = try FileManager.default.contentsOfDirectory(atPath: folder.path)
    #expect(files.filter { $0.hasSuffix(".db.unreadable") }.count == 1)
  }

  @Test func windowsThatStartTogetherOpenOneCore() async throws {
    _ = try await started()
    let s = session()
    async let one: Void = s.start()
    async let two: Void = s.start()
    async let three: Void = s.start()
    _ = await (one, two, three)
    #expect(s.phase == .open)
    #expect(s.problem == nil)
  }

  /// A write is a read and then a write: closing right after the tap must not cut it in half.
  @Test func closingFinishesTheWriteUnderWay() async throws {
    let s = try await started()
    let id = try #require(await s.add("Pay the rent today", from: .today))
    _ = try await screen(s, .today, as: Today.self) { $0.groups.contains { $0.rows.contains { $0.id == id } } }
    s.complete([id])
    s.close()
    try await Task.sleep(for: .milliseconds(300))
    let again = session()
    await again.start()
    let card = try await screen(again, .task(id), as: TaskCard.self)
    #expect(card.row.done)
  }

  @Test func aTickIsShownAfterItsMoment() async throws {
    let s = try await started()
    let id = try #require(await s.add("Water the plants", from: .other))
    let model = ScreenModel<TaskCard>(.task(id), s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    while model.shown.model == nil { try await Task.sleep(for: .milliseconds(5)) }
    s.complete([id], showing: .milliseconds(400))
    try await Task.sleep(for: .milliseconds(200))
    #expect(model.shown.model?.row.done == false)
    // A screen opened meanwhile doesn't wait.
    #expect(try await screen(s, .task(id), as: TaskCard.self) { $0.row.done }.row.done)
    try await Task.sleep(for: .milliseconds(500))
    #expect(model.shown.model?.row.done == true)
  }

  /// A flight: the days turn with the phone's zone, without a restart.
  @Test func aNewTimeZoneIsToldToTheCore() async throws {
    let zone = Zone()
    let s = Session(
      keys: keys, folder: folder,
      locality: Locality(
        zone: zone.name, language: "en", dayFirst: true, weekStartsOn: 1, inboxName: "Inbox"),
      clock: { Self.now })
    await s.start()
    await s.startLocal()
    // 9:41 in Berlin on the 10th is 22:41 in Honolulu on the 9th.
    let before = try await screen(s, .today, as: Today.self)
    zone.name = "Pacific/Honolulu"
    s.tick()
    let after = try await screen(s, .today, as: Today.self) { $0.today != before.today }
    #expect(before.today == "2026-11-10")
    #expect(after.today == "2026-11-09")
  }

  private final class Zone: @unchecked Sendable { var name = "Europe/Berlin" }

  /// The tour's task: a time and a tag nothing has yet.
  @Test func aNewTagAndATimeInTheDemo() async throws {
    let s = try await started()
    let today = ScreenModel<Today>(.today, s.hub)
    let running = Task { await today.run() }
    defer { running.cancel() }
    await s.fillDemo()
    #expect(s.undoable == nil)
    let text = "Water the tomatoes 18:00 #garden"
    for n in 1...text.count { _ = await s.preview(String(text.prefix(n))) }
    let id = try #require(await s.add(text, from: .today))
    let all = try await screen(s, .today, as: Today.self) {
      ($0.groups.flatMap(\.rows) + $0.evening).contains { $0.id == id }
    }
    let row = (all.groups.flatMap(\.rows) + all.evening).first { $0.id == id }
    #expect(row?.title == "Water the tomatoes")
    #expect(row?.tags == ["garden"])
  }

  /// iOS keeps a deleted app's Keychain, but not its files.
  @Test func installedAgainStartsAnew() async throws {
    _ = try await started()
    try FileManager.default.removeItem(at: folder)
    _ = try await started()
  }

  /// The app was killed in its first start, after the keys were made.
  @Test func aFirstStartCutShortGoesOn() async throws {
    let s = try await started()
    let id = try #require(await s.add("Kept", from: .today))
    guard case .object(var profile) = try JSON(
      text: String(decoding: #require(keys.read("profile")), as: UTF8.self))
    else { return }
    profile["begun"] = false
    keys.write("profile", Data(JSON.object(profile).text.utf8))
    let again = session()
    await again.start()
    #expect(again.phase == .open)
    let today = try await screen(again, .today, as: Today.self) { $0.open == 1 }
    #expect(today.groups.first?.rows.first?.id == id)
  }

  @Test func aTaskAddedOnTodayIsThereTickedAndBroughtBack() async throws {
    let s = try await started()
    let id = try #require(await s.add("Call Grandma 18:00 #family", from: .today))
    let today = try await screen(s, .today, as: Today.self) { $0.open == 1 }
    let row = try #require(today.groups.first?.rows.first)
    #expect(row.id == id)
    #expect(row.title.hasPrefix("Call Grandma"))
    #expect(row.tags == ["family"])
    #expect(row.when?.date.time == "18:00")

    s.complete([id])
    let ticked = try await screen(s, .today, as: Today.self) { $0.open == 0 }
    #expect(ticked.done.map(\.id) == [id])
    let undoable = try #require(s.undoable)
    #expect(undoable.kind == "done")
    s.undo(undoable)
    let back = try await screen(s, .today, as: Today.self) { $0.open == 1 }
    #expect(back.done.isEmpty)
  }

  @Test func theDemoFillsTodayAndTheLists() async throws {
    let s = try await started()
    await s.fillDemo()
    #expect(s.problem == nil)
    let browse = try await screen(s, .browse, as: Browse.self)
    let places = browse.areas.flatMap(\.lists)
    #expect(places.map(\.name) == ["Home", "Moving to the new flat", "Work", "Groceries"])
    #expect(places.first?.icon == .lucide("house"))
    let today = try await screen(s, .today, as: Today.self) { $0.done.count == 1 }
    let titles = today.groups.flatMap { g in g.rows.map { "\($0.listName): \($0.title)" } }
    #expect(
      titles.sorted() == [
        "Home: Pay the electricity bill", "Home: Water the plants", "Inbox: Book a table for four",
        "Moving to the new flat: Order internet for the new flat",
        "Work: Update the client on the timeline",
      ])
    #expect(today.evening.map(\.title) == ["Call Grandma"])
    // Every date and deadline typed was understood: no words of them are left in a title.
    let upcoming = try await screen(s, .upcoming, as: Upcoming.self)
    let coming = upcoming.groups.flatMap(\.rows).map(\.title)
    #expect(coming.contains("Return the library books"))
    #expect(coming.contains("Slides for the client presentation"))
    let move = try await screen(s, .list(places[1].id), as: ListScreen.self)
    #expect(move.parts.flatMap(\.rows).count == 7)
    // A weekday in a title would be its date, and the demo another one on that day.
    let work = try await screen(s, .list(places[2].id), as: ListScreen.self)
    let slides = work.parts.flatMap(\.rows).map(\.task).first { $0.title.hasPrefix("Slides") }
    #expect(slides?.when?.deadline == true)
  }

  /// Upcoming goes on for more than a screen in the long demo, for the tests that scroll it.
  @Test func theLongDemoFillsUpcomingToo() async throws {
    let s = try await started()
    await s.fillDemo(long: true)
    #expect(s.problem == nil)
    let upcoming = try await screen(s, .upcoming, as: Upcoming.self)
    let coming = Set(upcoming.groups.flatMap(\.rows).map(\.title))
    #expect(
      coming.isSuperset(of: [
        "Borrow a hand truck", "Clean the old flat", "Hand over the keys", "Buy a shower curtain",
      ]))
  }

  @Test func whatIsTypedIsReadBeforeItIsAdded() async throws {
    let s = try await started()
    let read = try #require(await s.preview("Dentist tomorrow 08:30 #health !high"))
    #expect(read.text == "Dentist")
    #expect(read.start == .init(date: "2026-11-11", time: "08:30"))
    #expect(read.tags == ["health"])
    #expect(read.priority == 3)
    let typed = Array("Dentist tomorrow 08:30 #health !high".utf16)
    #expect(
      read.spans.map { String(decoding: typed[$0.start..<$0.end], as: UTF16.self) }.joined(separator: " ")
        == "tomorrow 08:30")
  }

  @Test func aNewTaskTakesWhatWasPickedOnItsCard() async throws {
    let s = try await started()
    let list = try #require(await s.createList("Home"))
    let new = NewTask(from: .list(list), s)
    new.retitle("Call Mara tomorrow #work")
    new.pick(.when(.start("2026-11-20")))
    new.pick(.tag("phone", add: true))
    new.pick(.priority(2))
    var draft = NewTask.Draft()
    draft.notes = "About the **trip**"
    draft.checklist = true
    draft.lines = [.init("Dates"), .init(" "), .init("Price")]
    draft.lines[2].done = true
    draft = await new.take(draft)
    // What's picked is gone from the card, what the title says stays.
    #expect(new.card?.row.priority == 0)
    #expect(new.card?.row.tags == ["work"])
    let id = try #require(await s.add("Call Mara tomorrow #work", from: .list(list), draft: draft))
    let card = try await screen(s, .task(id), as: TaskCard.self) { !$0.checklist.isEmpty }
    // The date picked counts, so the title's words stay.
    #expect(card.row.title == "Call Mara tomorrow")
    #expect(card.when.chip?.start?.date == "2026-11-20")
    #expect(Set(card.row.tags) == ["work", "phone"])
    #expect(card.row.priority == 2)
    #expect(card.body == "About the **trip**")
    #expect(card.checklist.map(\.text) + card.checklistDone.map(\.text) == ["Dates", "Price"])

    // A failed add gives the picks back.
    new.restore(draft)
    #expect(await new.take(.init()).picks == draft.picks)

    // Picked anew meanwhile: that counts, the rest comes back too.
    new.pick(.priority(1))
    new.restore(draft)
    let both = await new.take(.init()).picks
    #expect(both["priority"] == 1)
    #expect(both["start"]?.present != nil)
    #expect(both["start"] == draft.picks["start"])

    // A tag picked meanwhile joins those that come back.
    new.pick(.tag("Phone", add: true))
    new.pick(.tag("garden", add: true))
    new.restore(draft)
    let joined = await new.take(.init()).picks["tags"]?.array?.compactMap(\.string)
    #expect(joined == (draft.picks["tags"]?.array?.compactMap(\.string) ?? []) + ["garden"])

    // Only a note: it gets a title.
    var note = NewTask.Draft()
    note.notes = "Something"
    note.unnamed = "Unnamed task"
    let bare = try #require(await s.add("", from: .today, draft: note))
    let made = try await screen(s, .task(bare), as: TaskCard.self) { _ in true }
    #expect(made.row.title == "Unnamed task")

    // The tag sheet of a task that isn't there yet.
    let tags = try await screen(s, .tags(of: [], "", first: nil, draft: ["phone"]), as: TagPicker.self) {
      _ in true
    }
    #expect(tags.rows.filter(\.on).map(\.tag) == ["phone"])
  }

  // @feature:tasks.add-card-picks
  @Test func filesPickedOnANewTaskGoWithIt() async throws {
    let s = try await started()
    let new = NewTask(from: .other, s)
    let words = Data("120 x 80".utf8)
    let size = try #require(await s.files.take(words, name: "size.txt", type: "text/plain", for: .newTask))
    let wrong = try #require(await s.files.take(words, name: "wrong.zip", type: "", for: .newTask))
    new.add([size, wrong])
    // Shown as a task's card shows them, from here.
    await until { new.card?.attachments.count == 2 }
    #expect(new.card?.attachments.map(\.id) == [size.id, wrong.id])
    #expect(new.card?.attachments.map(\.group) == [.page, .row])
    // One from Files says no type: it goes by its name, as once it's added.
    #expect(new.card?.attachments.map(\.type) == ["text/plain", "application/zip"])
    let shown = try #require(new.card?.attachments.first)
    let opened = try #require(await s.files.open(shown, of: Files.Purpose.newTask.task))
    #expect(try Data(contentsOf: opened.url) == words)
    #expect(opened.url.lastPathComponent == "size.txt")
    s.files.close(opened)

    s.files.letGo([try #require(new.remove(wrong.id))])
    await until { new.card?.attachments.count == 1 }
    #expect(s.files.uploads.isEmpty)

    // Without a title: the files are something to add.
    var draft = NewTask.Draft()
    #expect(!draft.filled)
    draft.files = new.takeFiles()
    draft.unnamed = "Unnamed task"
    #expect(draft.filled)
    draft = await new.take(draft)
    #expect(new.files.isEmpty)
    #expect(new.card?.attachments.isEmpty == true)
    let id = try #require(await s.add("", from: .other, draft: draft))
    let card = try await screen(s, .task(id), as: TaskCard.self) { !$0.attachments.isEmpty }
    #expect(card.row.title == "Unnamed task")
    #expect(card.attachments.map(\.name) == ["size.txt"])
    await until { s.files.uploads.isEmpty }

    // A failed add gives them back, once.
    new.restore(draft)
    new.restore(draft)
    #expect(new.files == [size])
  }

  // @feature:attachments.edit-picture
  @Test func anEditedPictureIsPutBackWithUndo() async throws {
    let s = try await started()
    let id = try #require(await s.add("Paint the fence", from: .other))
    s.files.attach(
      [try #require(await s.files.take(Data([1]), name: "Fence.jpg", type: "image/jpeg"))], to: id)
    let before = try await screen(s, .task(id), as: TaskCard.self) { $0.attachments.count == 1 }
      .attachments[0]
    let opened = try #require(await s.files.open(before, of: id))
    await s.files.draft(of: before, on: id, from: opened.url).save(FilesTests.drawn(1)).value
    let after = try await screen(s, .task(id), as: TaskCard.self) { $0.attachments.first?.size == 3 }
      .attachments
    #expect(after.count == 1)
    await until { s.undoable != nil }
    let done = try #require(s.undoable)
    #expect(done.lost == .picture(before.id, edited: after[0].id, item: id))
    s.undo(done)
    let back = try await screen(s, .task(id), as: TaskCard.self) { $0.attachments.first?.size == 1 }
      .attachments
    #expect(back.map(\.name) == ["Fence.jpg"])
  }

  /// The app was ended with a new task's picture in the editor.
  // @feature:attachments.edit-picture
  @Test(arguments: [true, false])
  func aNewTasksEditedPictureIsThereAgain(saved: Bool) async throws {
    let first = try await started()
    let photo = try #require(
      await first.files.take(Data([1]), name: "1.jpg", type: "image/jpeg", for: .newTask))
    let shown = NewTask(from: .other, first)
    shown.add([photo])
    await until { shown.card?.attachments.count == 1 }
    let its = KeptEdits(first.files.taken, "edited")
    try its.keep(
      .init(
        its: .init(name: "1.jpg", type: "image/jpeg", purpose: .newTask, replaces: photo.id),
        doc: FilesTests.drawn(1), saved: saved), of: first.files.place(photo))
    first.close()

    let again = session()
    await again.start()
    let store = try #require(again.openStore)
    await until { again.unaddedFiles(in: store).contains { $0.id == "edited.taken" } }
    #expect(again.unaddedFiles(in: store).map(\.id) == (saved ? [] : [photo.id]) + ["edited.taken"])
  }

  // @feature:attachments.edit-picture
  @Test func aPictureOfANewTaskIsEditedOnItsCard() async throws {
    let s = try await started()
    let new = NewTask(from: .other, s)
    let one = try #require(await s.files.take(Data([1]), name: "1.jpg", type: "image/jpeg", for: .newTask))
    let two = try #require(await s.files.take(Data([2]), name: "2.jpg", type: "image/jpeg", for: .newTask))
    new.add([one, two])
    await until { new.card?.attachments.count == 2 }
    func edit(_ n: UInt8) async throws -> Picked {
      let shown = try #require(new.card?.attachments.first)
      let task = Files.Purpose.newTask.task
      let opened = try #require(await s.files.open(shown, of: task))
      var got: Picked?
      await s.files.draft(of: shown, on: task, from: opened.url) { made, _ in got = made }
        .save(FilesTests.drawn(Int(n))).value
      let made = try #require(got)
      new.swap(shown.id, for: made)
      await until { new.card?.attachments.first?.id == made.id }
      return made
    }
    func kept() -> Set<String> {
      let all = (try? FileManager.default.contentsOfDirectory(atPath: s.files.taken.path)) ?? []
      return Set(all.filter { $0.hasSuffix(".taken") })
    }
    let first = try await edit(1)
    #expect(new.files == [first, two])
    #expect(kept() == [one.id, two.id, first.id])
    s.undo(try #require(s.undoable))
    #expect(new.files == [one, two])
    #expect(s.undoable == nil)
    await until { kept() == [one.id, two.id] }
    await until { new.card?.attachments.first?.id == one.id }

    // The next one's Undo leads back to this one: the first of them goes.
    let second = try await edit(2)
    let third = try await edit(3)
    await until { kept() == [two.id, second.id, third.id] }
    // Added with it: nothing is left to undo.
    #expect(new.takeFiles() == [third, two])
    #expect(s.undoable == nil)
    await until { kept() == [two.id, third.id] }
  }

  // @feature:comments.reply-edit-delete
  @Test func aCommentsEditIsGoneOnWithWhenItsCardIsOpenAgain() async throws {
    let s = try await started()
    var edit = Typed("We meet at nine")
    edit.text = "We meet at ten"
    s.leave(edit, of: "one", in: s.openStore)
    s.leave(edit, of: "one", in: "another")
    #expect(s.takeEdit(of: "two") == nil)
    let left = try #require(s.takeEdit(of: "one"))
    #expect(left.text == "We meet at ten")
    #expect(left.over == "We meet at nine")
    // Its field's now.
    #expect(s.takeEdit(of: "one") == nil)
  }

  /// A row that only went out of sight, with another tab or a page over it, still has its text.
  // @feature:comments.reply-edit-delete
  @Test(arguments: ["saved", "cancelled"])
  func aCommentsFieldStaysClosed(after how: String) async throws {
    let s = try await started()
    var typed = Typed("stored")
    typed.text = "typed"
    var field: Typed? = typed
    s.leave(try #require(field), of: "c", in: s.openStore)
    field = Typed.resumed(field, kept: s.takeEdit(of: "c"), failed: nil).field
    #expect(field == typed)
    field?.text = "typed on"
    // Out of sight and back once more: the newer text stays.
    field = Typed.resumed(field, kept: typed, failed: nil).field
    #expect(field?.text == "typed on")
    if how == "saved" { #expect(field?.take() == "typed on") }
    field = nil
    #expect(Typed.resumed(field, kept: s.takeEdit(of: "c"), failed: nil).field == nil)
  }

  // @feature:tasks.add-card-picks
  @Test func filesOfATaskNeverAddedWaitForTheNext() async throws {
    let s = try await started()
    let one = try #require(await s.files.take(Data([1]), name: "1.jpg", type: "", for: .newTask))
    let late = try #require(await s.files.take(Data([2]), name: "2.jpg", type: "", for: .newTask))
    var rest = NewTask.Draft()
    rest.files = [one]
    s.leave("Frame it", rest, in: s.openStore)
    // Still being copied as the form closed.
    s.leave([late], in: s.openStore)
    #expect(await s.startSyncing() == "new_files")
    let kept = try #require(s.takeUnadded())
    #expect(kept.title == "Frame it")
    #expect(kept.rest.files == [one, late])
    #expect(s.takeUnadded() == nil)

    // The app was ended with them on its card: a photo may be the only one there is.
    let again = session()
    await again.start()
    let left = try #require(again.takeUnadded())
    #expect(left.title.isEmpty)
    #expect(Set(left.rest.files) == [one, late])
    let id = try #require(await again.add("Frame it", from: .other, draft: left.rest))
    _ = try await screen(again, .task(id), as: TaskCard.self) { $0.attachments.count == 2 }
    await until {
      again.files.uploads.isEmpty
        && (try? FileManager.default.contentsOfDirectory(atPath: again.files.taken.path)) == []
    }
    let last = session()
    await last.start()
    #expect(last.takeUnadded() == nil)
    #expect(last.files.uploads.isEmpty)
  }

  // @feature:tasks.quick-add-keep-text
  @Test func wordsKeptAsTextMeanNothingInThatTask() async throws {
    let s = try await started()
    let new = NewTask(from: .anytime, s)
    let title = "Listen to Tomorrow #work"
    new.retitle(title)
    await until { new.read?.what.spans.count == 1 }
    new.keep(asText: "Tomorrow")
    await until { new.read?.what.spans.isEmpty == true }
    #expect(new.card?.when.chip?.start == nil)
    let kept = await new.take(.init())
    #expect(kept.asText == ["tomorrow"])
    let id = try #require(await s.add(title, from: .anytime, draft: kept))
    let card = try await screen(s, .task(id), as: TaskCard.self) { _ in true }
    #expect(card.row.title == "Listen to Tomorrow")
    #expect(card.row.tags == ["work"])
    #expect(card.when.chip?.start == nil)

    // The next task reads them again, unless the add failed.
    new.retitle(title)
    #expect(await new.take(.init()).asText.isEmpty)
    #expect(new.read?.what.spans.count == 1)
    new.restore(kept)
    #expect(await new.take(.init()).asText == ["tomorrow"])
  }

  @Test func aNewTasksChecklistButtonLosesNothing() async throws {
    let s = try await started()
    let new = NewTask(from: .today, s)
    var draft = NewTask.Draft()
    draft.notes = "For Sunday"
    draft.checklist = true
    draft.lines = [.init("Milk"), .init("Eggs")]
    draft.lines[1].done = true
    let off = try #require(await new.switched(draft))
    #expect(!off.checklist && off.lines.isEmpty)
    #expect(off.notes == "For Sunday\n\n- [ ] Milk\n- [x] Eggs")
    let on = try #require(await new.switched(off))
    #expect(on.checklist && on.notes == "For Sunday")
    #expect(on.lines.map(\.text) == ["Milk", "Eggs"])
    #expect(on.lines.map(\.done) == [false, true])
  }

  // @feature:lists.reorder @feature:views.phone-arrange
  @Test func aDropStaysUntilASlowStoreHasIt() async throws {
    let s = try await started()
    let mail = try #require(await s.createList("Mail"))
    let site = try #require(await s.createList("Site"))
    let watching = Task { await s.browse.run() }
    defer { watching.cancel() }
    var lists: [String] {
      (s.browse.shown.model?.areas.flatMap(\.lists).map(\.id) ?? []).filter { [mail, site].contains($0) }
    }
    await until { lists == [mail, site] }
    let area = try #require(s.browse.shown.model?.areas.first { $0.lists.contains { $0.id == site } })
    let to = try #require(area.lists.firstIndex { $0.id == mail })

    let driver = try #require(s.driver)
    driver.storing.suspend()
    s.moveList(site, into: area.id, at: to)
    var written = false
    let waiting = Task {
      await s.browse.written()
      written = true
    }
    try await Task.sleep(for: .milliseconds(300))
    #expect(!written)
    #expect(lists == [mail, site])
    driver.storing.resume()
    await waiting.value
    // Shown by then, not some time after.
    #expect(lists == [site, mail])

    // Where nothing changes it ends too.
    s.moveList(site, into: area.id, at: to)
    await s.browse.written()
    #expect(lists == [site, mail])
  }

  // The same for a list's page, whose screen changes with its look.
  @Test func aListsPageHasWhatWasWritten() async throws {
    let s = try await started()
    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    let home = try #require(await s.createList("Home"))
    await s.add("Pears", from: .list(home))
    let page = Listing(home, s.hub, kept: kept)
    // Nothing to wait for while it isn't shown.
    await page.written()
    let watching = Task { await page.run() }
    defer { watching.cancel() }
    var titles: [String] { page.shown.model?.parts.flatMap(\.rows).map(\.task.title) ?? [] }
    await until { titles == ["Pears"] }

    let driver = try #require(s.driver)
    driver.storing.suspend()
    let adding = Task { await s.add("Quinces", from: .list(home)) }
    try await Task.sleep(for: .milliseconds(100))
    var written = false
    let waiting = Task {
      await page.written()
      written = true
    }
    try await Task.sleep(for: .milliseconds(200))
    #expect(!written)
    driver.storing.resume()
    await waiting.value
    #expect(titles.count == 2)
    _ = await adding.value
  }

  // A new look is a new screen: who waits for the old one is let go, whenever it changes.
  @Test(arguments: [false, true])
  func aNewLookLetsGoOfWhoWaitsForADrop(afterTheWrite: Bool) async throws {
    let s = try await started()
    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    let home = try #require(await s.createList("Home"))
    await s.add("Pears", from: .list(home))
    let page = Listing(home, s.hub, kept: kept)
    var watching = Task { await page.run() }
    await until { page.shown.model != nil }

    let driver = try #require(s.driver)
    driver.storing.suspend()
    let adding = Task { await s.add("Quinces", from: .list(home)) }
    try await Task.sleep(for: .milliseconds(100))
    var written = false
    let waiting = Task {
      await page.written()
      written = true
    }
    try await Task.sleep(for: .milliseconds(100))
    #expect(!written)
    if afterTheWrite { driver.storing.resume() }
    // As the page's `.task(id:)` does it.
    watching.cancel()
    page.showsDone = true
    watching = Task { await page.run() }
    defer { watching.cancel() }
    if !afterTheWrite {
      try await Task.sleep(for: .milliseconds(100))
      driver.storing.resume()
    }
    await until { written }
    #expect(written)
    await until { page.shown.model?.parts.flatMap(\.rows).count == 2 }
    #expect(page.shown.model?.parts.flatMap(\.rows).count == 2)
    waiting.cancel()
    _ = await adding.value
  }

  // @feature:lists.reorder @feature:views.phone-arrange
  @Test func listsAndAreasAreDraggedIntoPlace() async throws {
    let s = try await started()
    let work = try #require(await s.createArea("Work", personal: "Personal"))
    let home = try #require(await s.createArea("Home", personal: "Personal"))
    var ids: [String: String] = [:]
    for (name, area) in [("Mail", work), ("Site", work), ("Garden", home)] {
      let id = try #require(await s.createList(name))
      ids[name] = id
      s.moveList(id, toArea: area)
      await until { s.browse.shown.model?.areas.contains { $0.id == area && $0.lists.contains { $0.id == id } } == true }
    }
    var names: [String] {
      (s.browse.shown.model.map { Arrange($0.areas).lines } ?? []).map {
        switch $0 {
        case .area(let area, _): "# \(area.name ?? "-")"
        case .list(let list): list.name
        }
      }
    }
    func at(_ name: String) throws -> Int { try #require(names.firstIndex(of: name)) }
    func drag(_ from: Int, before to: Int) throws -> [String] {
      var arrange = Arrange(try #require(s.browse.shown.model).areas)
      switch arrange.move(from: from, to: to) {
      case .area(let id, let to): s.moveArea(id, to: to)
      case .list(let id, let area, let to, let ask):
        #expect(ask == nil)
        s.moveList(id, into: area, at: to)
      case nil: Issue.record("It didn't move")
      }
      return arrange.lines.map {
        switch $0 {
        case .area(let area, _): "# \(area.name ?? "-")"
        case .list(let list): list.name
        }
      }
    }
    // Among its own, into another area, and to the front of one.
    for (list, before) in [("Site", "Mail"), ("Site", "Garden"), ("Garden", "Mail")] {
      let shown = try drag(at(list), before: at(before))
      await until { names == shown }
      #expect(names == shown)
    }
    // To the end of the last one, then an area with what's in it.
    let last = try drag(at("Garden"), before: names.count)
    await until { names == last }
    #expect(names == last)
    let whole = try drag(at("# Home"), before: at("# Work"))
    await until { names == whole }
    #expect(names == whole)
    #expect(try at("# Home") < at("# Work"))
    #expect(s.problem == nil)

    // Where it is already, nothing moves.
    var same = Arrange(try #require(s.browse.shown.model).areas)
    let mail = try at("Mail")
    #expect(same.move(from: mail, to: mail) == nil)
    #expect(same.move(from: mail, to: mail + 1) == nil)
    // A step at a time, as VoiceOver moves it: past what it can't change places with.
    let up = try #require(same.step(mail, up: true))
    #expect(up < mail && same.move(from: mail, to: up) != nil)
    let bottom = same.lines.count - 1
    #expect(same.step(bottom, up: false) == nil)
  }

  // @feature:lists.reorder
  @Test func aDraggedLineGoesPastTheOnesItHalfCovers() {
    let heights = [48.0, 44, 44, 44]
    func place(_ from: Int, by: Double) -> Int {
      Arrange.place(
        of: from, middle: heights[..<from].reduce(0, +) + heights[from] / 2 + by, heights: heights)
    }
    #expect(place(2, by: 0) == 2)
    #expect(place(2, by: -21) == 2)
    #expect(place(2, by: -23) == 1)
    #expect(place(2, by: 21) == 2)
    #expect(place(2, by: 23) == 4)
    // Let go right on the next one, up or down.
    #expect(place(2, by: -44) == 1)
    #expect(place(2, by: 44) == 4)
    #expect(place(2, by: 900) == 4)
    #expect(place(3, by: -900) == 0)
  }

  // @feature:tasks.unnest
  @Test func aSubtaskBecomesATaskOfItsOwn() async throws {
    let s = try await started()
    let id = try #require(await s.add("Fix the bike", from: .today))
    // As the user: under a task that's shown.
    _ = try await screen(s, .task(id), as: TaskCard.self)
    s.addSubtask(of: id, "Buy a tube")
    let whole = try await screen(s, .task(id), as: TaskCard.self) { !$0.subtasks.isEmpty }
    let tube = try #require(whole.subtasks.first?.id)
    let nested = try await screen(s, .task(tube), as: TaskCard.self)
    #expect(nested.parentTitle == "Fix the bike")
    s.unnest([tube])
    _ = try await screen(s, .task(tube), as: TaskCard.self) { $0.parentTitle == nil }
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.subtasks.isEmpty }
    #expect(s.undoable?.kind == "unnested")
    #expect(s.problem == nil)
  }

  @Test func whatHappenedIsShownAndNarrowed() async throws {
    let s = try await started()
    let bike = try #require(await s.add("Fix the bike", from: .today))
    _ = try #require(await s.add("Water the plants", from: .today))
    s.complete([bike])
    func shown(
      _ filter: Activity.Filter, _ ready: @escaping @Sendable (Activity) -> Bool
    ) async throws -> Activity {
      try await screen(s, .page(.activity(filter, limit: 60)), as: Activity.self, until: ready)
    }
    let all = try await shown(.init()) { $0.cards.count >= 2 && !$0.cards.allSatisfy { $0.lines.count < 2 } }
    #expect(all.any && !all.filtering && all.empty == nil)
    #expect(all.kinds.contains { $0.kind == "completed" })

    let own = try await shown(.init(task: bike)) { ($0.total ?? 0) >= 2 }
    #expect(own.cards.allSatisfy { $0.item == bike })

    var filter = Activity.Filter()
    filter.tap(\.kinds, "completed")
    let done = try await shown(filter) { !$0.cards.isEmpty }
    #expect(done.filtering && done.cards.map(\.item) == [bike])
    filter.tap(\.kinds, "completed")
    #expect(filter == .init())
    filter.query = "nothing like it"
    #expect(try await shown(filter) { $0.empty != nil }.empty == .filtered)
  }

  @Test func aTaskIsFollowedAndNoLonger() async throws {
    let s = try await started()
    let id = try #require(await s.add("Fix the bike", from: .today))
    let was = try await screen(s, .task(id), as: TaskCard.self).following
    s.follow(id, !was)
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.following != was }
    s.follow(id, was)
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.following == was }
    #expect(s.problem == nil)
  }

  @Test func aSubtaskACommentAndAMove() async throws {
    let s = try await started()
    let list = try #require(await s.createList("Home", color: "green"))
    let id = try #require(await s.add("Fix the bike", from: .today))
    _ = try await screen(s, .task(id), as: TaskCard.self)
    s.addSubtask(of: id, "Buy a tube tomorrow")
    s.comment(on: id, "The rear one")
    let card = try await screen(s, .task(id), as: TaskCard.self) {
      !$0.subtasks.isEmpty && !$0.comments.isEmpty
    }
    #expect(card.subtasks.map(\.title) == ["Buy a tube"])
    #expect(card.subtaskProgress == .init(done: 0, total: 1))
    #expect(card.comments.map(\.body) == ["The rear one"])
    s.move([id], to: list)
    let moved = try await screen(s, .list(list), as: ListScreen.self) { !$0.parts.flatMap(\.rows).isEmpty }
    #expect(moved.parts.flatMap(\.rows).map(\.task.title) == ["Fix the bike", "Buy a tube"])
    #expect(moved.parts.flatMap(\.rows).map(\.depth) == [0, 1])
    let row = try await screen(s, .today, as: Today.self) { $0.groups.first?.list?.name == "Home" }
    #expect(row.groups.first?.rows.first?.progress == .init(done: 0, total: 1))
    #expect(s.problem == nil)
  }

  nonisolated static let work = """
    BEGIN:VCALENDAR
    X-WR-CALNAME:Work
    BEGIN:VEVENT
    UID:standup
    DTSTART:20261110T090000Z
    DTEND:20261110T093000Z
    SUMMARY:Design review
    LOCATION:Room 2
    DESCRIPTION:Notes at https://notes.example/1
    ORGANIZER;CN=Mira:mailto:mira@example.com
    ATTENDEE;CN=Ben;PARTSTAT=ACCEPTED:mailto:ben@example.com
    END:VEVENT
    END:VCALENDAR
    """.replacingOccurrences(of: "\n", with: "\r\n")

  // @feature:calendars.add-ics
  // @feature:calendars.manage
  // @feature:calendar.events
  @Test func aCalendarByLinkShowsItsEventsAndIsRemovedAndBack() async throws {
    let hosts = CalendarFetchTests.Hosts {
      $0.url.path == "/work.ics"
        ? CalendarFetchTests.file(Self.work, ["etag": "\"1\""])
        : .init(status: 404, headers: [:], body: Data())
    }
    let s = try await started(calendars: hosts)
    let page = PageKey.calendars
    #expect(try await screen(s, .page(page), as: WebCalendars.self).calendars.isEmpty)

    s.addCalendar("https://cal.example/gone.ics", name: "", color: "blue")
    let refused = try await screen(s, .page(page), as: WebCalendars.self) { $0.check?.error != nil }
    #expect(refused.check?.error == "upstream:404" && refused.calendars.isEmpty)
    s.forgetCalendarCheck()

    s.addCalendar("webcal://cal.example/work.ics", name: "", color: "teal")
    let added = try await screen(s, .page(page), as: WebCalendars.self) {
      $0.check?.done == true && $0.calendars.first?.fetchedAt != nil
    }
    let one = try #require(added.calendars.first)
    #expect(one.name == "Work" && one.color == "teal" && one.error == nil)

    let shows: (CalendarDays) -> Bool = { $0.days.contains { !$0.blocks.isEmpty } }
    let days = try await screen(
      s, .page(.calendarDays(from: nil, count: 3)), as: CalendarDays.self, until: shows)
    let item = try #require(days.days.flatMap(\.blocks).first?.item)
    let event = try await screen(s, .page(.calendarEvent(item.key)), as: CalendarEvent.self)
    #expect(event.title == "Design review" && event.calendar == "Work")
    #expect(event.time == .between(10 * 60, 10 * 60 + 30))
    #expect(event.location == "Room 2" && event.organizer?.name == "Mira")
    #expect(event.guests.map(\.name) == ["Ben"] && event.answers.yes == 1)
    #expect(event.description.compactMap(\.href) == ["https://notes.example/1"])
    // @feature:search.events
    let found = try await screen(s, .search("design rev"), as: SearchResults.self) {
      !$0.events.isEmpty
    }
    let hit = try #require(found.events.first)
    #expect(hit.title == "Design review" && hit.color == "teal" && hit.start == 10 * 60)
    #expect(try await screen(s, .page(.calendarEvent(hit.key)), as: CalendarEvent.self).title == hit.title)

    s.makeTask(ofEvent: item.key, untitled: "Untitled")
    let inbox = try #require(try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    let list = try await screen(s, .list(inbox.id), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).contains { $0.task.title == "Design review" }
    }
    #expect(list.parts.flatMap(\.rows).count == 1)

    s.change(calendar: one.id, .name("Office"))
    s.change(calendar: one.id, .shown(false))
    let hidden = try await screen(s, .page(page), as: WebCalendars.self) {
      $0.calendars.first?.hidden == true && $0.calendars.first?.name == "Office"
    }
    #expect(hidden.calendars.count == 1)

    s.remove(calendar: one.id)
    #expect(
      try await screen(s, .page(page), as: WebCalendars.self) { $0.calendars.isEmpty }.calendars.isEmpty)
    s.undo(try #require(s.undoable))
    #expect(
      try await screen(s, .page(page), as: WebCalendars.self) { !$0.calendars.isEmpty }
        .calendars.first?.name == "Office")
  }

  // @feature:calendars.add-ics
  @Test func aCalendarAddedOfflineSaysSo() async throws {
    let s = try await started(
      calendars: CalendarFetchTests.Hosts { _ in throw CalendarFetch.Failure.offline })
    s.addCalendar("https://cal.example/work.ics", name: "", color: "teal")
    let tried = try await screen(s, .page(.calendars), as: WebCalendars.self) { $0.check?.error != nil }
    #expect(tried.check?.error == "offline" && tried.calendars.isEmpty)
  }

  // @feature:calendars.add-ics
  /// Kept over a restart, and fetched again once it's due, asking after what it had.
  @Test func aCalendarIsKeptAndAskedAfterADayLater() async throws {
    let hosts = CalendarFetchTests.Hosts {
      $0.headers["if-none-match"] == nil
        ? CalendarFetchTests.file(Self.work, ["etag": "\"1\""])
        : .init(status: 304, headers: [:], body: Data())
    }
    let first = try await started(calendars: hosts)
    first.addCalendar("https://cal.example/work.ics", name: "", color: "teal")
    _ = try await screen(first, .page(.calendars), as: WebCalendars.self) {
      $0.calendars.first?.fetchedAt != nil
    }
    let before = hosts.asked.count
    let later = Self.now.addingTimeInterval(86400)
    let s = session(calendars: hosts, clock: { later })
    await s.start()
    let days = try await screen(
      s, .page(.calendarDays(from: "2026-11-10", count: 1)), as: CalendarDays.self
    ) { !($0.days.first?.blocks.isEmpty ?? true) }
    #expect(days.days.first?.blocks.map(\.item.title) == ["Design review"])
    await until { hosts.asked.count > before }
    #expect(hosts.asked.count == before + 1)
    #expect(hosts.asked.last?.headers["if-none-match"] == "\"1\"")
    let after = try await screen(s, .page(.calendars), as: WebCalendars.self) { !$0.refreshing }
    #expect(after.calendars.first?.error == nil && after.calendars.first?.updatedAgo == nil)
  }

  // @feature:calendar.add-task
  // @feature:calendar.views
  @Test func aTapOnTheCalendarAddsATaskThere() async throws {
    let s = try await started()
    let today = try await screen(s, .page(.calendarDays(from: nil, count: 3)), as: CalendarDays.self)
    #expect(today.days.count == 3 && today.days[0].today)
    let date = today.days[1].date
    // In the half hour under the finger.
    await s.add("Call Ben", from: .calendar(date: date, minute: 9 * 60 + 44))
    await s.add("Bake", from: .calendar(date: date, minute: nil))
    let days = try await screen(
      s, .page(.calendarDays(from: nil, count: 3)), as: CalendarDays.self
    ) { $0.days[1].blocks.count == 1 && $0.days[1].untimed.count == 1 }
    let block = try #require(days.days[1].blocks.first)
    #expect(block.item.title == "Call Ben" && block.from == "09:30" && block.point)
    #expect(block.column == 0 && block.columns == 1)
    #expect(days.days[1].untimed.map(\.title) == ["Bake"])
    #expect(days.bars.isEmpty)
    let week = try await screen(
      s, .page(.calendarDays(from: today.next, count: 7)), as: CalendarDays.self)
    #expect(week.days.count == 7 && !week.days[0].today)
  }

  // @feature:calendar.layers
  @Test func theCalendarShowsWhatIsChosen() async throws {
    let s = try await started()
    let list = try #require(await s.createList("Garden", icon: "lucide:sprout", color: "green"))
    let page = ScreenKey.page(.calendarLayers)
    var layers = try await screen(s, page, as: CalendarLayers.self) {
      $0.groups.first?.rows.contains { $0.key == "list:\(list)" } == true
    }
    let garden = try #require(layers.groups[0].rows.first { $0.key == "list:\(list)" })
    #expect(garden.shown && garden.mark == .list(.lucide("sprout"), color: "green", inbox: false))
    #expect(layers.groups[0].rows.contains { $0.mark == .deadlines && $0.name == nil })

    s.changeLayers(garden.toggle)
    layers = try await screen(s, page, as: CalendarLayers.self) { $0.hidden == 1 }
    #expect(layers.groups[0].rows.first { $0.key == garden.key }?.shown == false)
    s.changeLayers(try #require(garden.only))
    layers = try await screen(s, page, as: CalendarLayers.self) { $0.hidden > 1 }
    #expect(layers.groups[0].rows.filter(\.shown).map(\.key).contains(garden.key))
    s.changeLayers(layers.showEverything)
    layers = try await screen(s, page, as: CalendarLayers.self) { $0.hidden == 0 }

    // Done tasks and declined events, each switched over.
    for key in ["completed", "declined"] {
      let on = { @Sendable (l: CalendarLayers) in key == "completed" ? l.completed : l.declined }
      let was = on(layers)
      s.changeLayers(layers.turned(key))
      layers = try await screen(s, page, as: CalendarLayers.self) { on($0) != was }
    }
  }

  // @feature:calendar.drag-move
  @Test func aTaskIsDraggedInTheCalendar() async throws {
    let s = try await started()
    let page = ScreenKey.page(.calendarDays(from: nil, count: 3))
    let dates = try await screen(s, page, as: CalendarDays.self).days.map(\.date)
    await s.add("Bake", from: .calendar(date: dates[0], minute: nil))
    let first = try await screen(s, page, as: CalendarDays.self) { $0.days[0].untimed.count == 1 }
    let id = try #require(first.days[0].untimed.first?.taskId)

    // Onto the hours of another day, at the quarter hour shown.
    s.schedule(id, on: dates[1], minute: CalendarDrag.snapped(10 * 60 + 11))
    var days = try await screen(s, page, as: CalendarDays.self) { $0.days[1].blocks.count == 1 }
    #expect(days.days[1].blocks[0].from == "10:15" && days.days[0].untimed.isEmpty)
    s.stretch(id, to: 12 * 60)
    days = try await screen(s, page, as: CalendarDays.self) { $0.days[1].blocks.first?.to != nil }
    #expect(days.days[1].blocks[0].to == "12:00")

    // In the month it keeps its time, and its length.
    s.schedule(id, keepingItsTimeOn: dates[2])
    days = try await screen(s, page, as: CalendarDays.self) { $0.days[2].blocks.count == 1 }
    #expect(days.days[2].blocks[0].from == "10:15" && days.days[2].blocks[0].to == "12:00")
    s.schedule(id, on: dates[2], minute: nil)
    days = try await screen(s, page, as: CalendarDays.self) { $0.days[2].untimed.count == 1 }
    #expect(days.days[2].blocks.isEmpty)
  }

  // @feature:calendar.plan-mode
  @Test func whatIsLeftIsPlacedInPlanMode() async throws {
    let s = try await started()
    let plan = ScreenKey.page(.calendarPlan)
    let page = ScreenKey.page(.calendarDays(from: nil, count: 2))
    #expect(try await screen(s, plan, as: CalendarPlan.self).count == 0)
    let bake = try #require(await s.add("Bake {1h}", from: .other))
    let post = try #require(await s.add("Post the parcel", from: .other))
    var left = try await screen(s, plan, as: CalendarPlan.self) { $0.count == 2 }
    #expect(Set(left.tasks.map(\.id)) == [bake, post])
    var days = try await screen(s, page, as: CalendarDays.self) { $0.days[0].plan != nil }
    #expect(days.days.allSatisfy { $0.plan?.booked == 0 && $0.plan?.gaps.isEmpty == false })
    let tomorrow = days.days[1].date

    let planning = Planning(on: true)
    #expect(!planning.tap(tomorrow, minute: 600, s), "none waits")
    planning.choosing = true
    planning.pick(try #require(left.tasks.first { $0.id == bake }))
    planning.told(left)
    #expect(planning.waiting?.id == bake && !planning.choosing)
    #expect(planning.tap(tomorrow, minute: 10 * 60 + 47, s))
    #expect(planning.waiting == nil && planning.on)
    days = try await screen(s, page, as: CalendarDays.self) { $0.days[1].blocks.count == 1 }
    #expect(days.days[1].blocks[0].from == "10:30")
    let gaps = try #require(days.days[1].plan?.gaps)
    #expect(gaps.contains { $0.end == 10 * 60 + 30 }, "free until then")

    // At a minute that no drag gives, and on a day without a time.
    left = try await screen(s, plan, as: CalendarPlan.self) { $0.count == 1 }
    planning.pick(try #require(left.tasks.first))
    planning.place(on: tomorrow, at: 13 * 60 + 10, s)
    days = try await screen(s, page, as: CalendarDays.self) { $0.days[1].blocks.count == 2 }
    #expect(days.days[1].blocks[1].from == "13:10")
    #expect(try await screen(s, plan, as: CalendarPlan.self) { $0.count == 0 }.tasks.isEmpty)
    let call = try #require(await s.add("Call Tom", from: .other))
    left = try await screen(s, plan, as: CalendarPlan.self) { $0.count == 1 }
    planning.pick(left.tasks[0])
    #expect(planning.tap(tomorrow, minute: nil, s))
    days = try await screen(s, page, as: CalendarDays.self) { $0.days[1].untimed.count == 1 }
    #expect(days.days[1].untimed[0].taskId == call)
  }

  // @feature:calendar.plan-mode
  @Test func whatIsDoneElsewhereWaitsNoLonger() async throws {
    let s = try await started()
    let plan = ScreenKey.page(.calendarPlan)
    let id = try #require(await s.add("Bake", from: .other))
    await s.add("Post the parcel", from: .other)
    let planning = Planning(on: true)
    let left = try await screen(s, plan, as: CalendarPlan.self) { $0.count == 2 }
    planning.pick(try #require(left.tasks.first { $0.id == id }))
    s.complete([id])
    planning.told(try await screen(s, plan, as: CalendarPlan.self) { $0.count == 1 })
    #expect(planning.waiting == nil && planning.on)
    planning.pick(left.tasks[0])
    planning.turn(false)
    #expect(planning.waiting == nil && !planning.on)
  }

  // @feature:calendar.plan-mode
  @Test func planModesHoursFillADay() throws {
    func plan(_ booked: Int) throws -> DayPlan {
      try JSONDecoder().decode(
        DayPlan.self, from: Data(#"{"booked":\#(booked),"gaps":[],"soon":false}"#.utf8))
    }
    #expect(try plan(240).filled == 0.5 && !plan(480).over)
    #expect(try plan(490).over && plan(490).filled == 1)
    #expect(DayPlan.Gap(start: 550, end: 640).places == [550, 570, 600, 630])
    #expect(DayPlan.Gap(start: 540, end: 600).places == [540, 570])
    #expect(Planning.halfHour(-3) == 0 && Planning.halfHour(1440) == 1410)
    func changes(_ more: String) throws -> Int64? {
      try JSONDecoder().decode(
        CalendarDays.self,
        from: Data(#"{"from":"a","prev":"a","next":"a","today":"a","bars":[],"days":[]\#(more)}"#.utf8)
      ).changesAt
    }
    #expect(try changes(#","nextDayAt":9,"planMovesAt":5"#) == 5)
    #expect(try changes(#","nextDayAt":9"#) == 9)
    #expect(try changes("") == nil)
  }

  // @feature:comments.draft
  // @feature:comments.reply-edit-delete
  @Test func aCommentIsChangedDeletedAndBack() async throws {
    let s = try await started()
    let id = try #require(await s.add("Fix the bike", from: .today))
    s.draft("The rear", on: id)
    var card = try await screen(s, .task(id), as: TaskCard.self) { $0.draft == "The rear" }
    #expect(card.draft == "The rear")
    s.comment(on: id, "The rear one")
    card = try await screen(s, .task(id), as: TaskCard.self) { !$0.comments.isEmpty }
    let comment = try #require(card.comments.first)
    #expect(comment.own && !comment.unread)
    s.edit(comment, on: id, "The front one", over: comment.body)
    card = try await screen(s, .task(id), as: TaskCard.self) { $0.comments.first?.editedAt != nil }
    #expect(card.comments.map(\.body) == ["The front one"])
    s.delete(comment, on: id)
    card = try await screen(s, .task(id), as: TaskCard.self) { $0.comments.isEmpty }
    #expect(card.comments.isEmpty)
    let done = try #require(s.undoable)
    s.undo(done)
    card = try await screen(s, .task(id), as: TaskCard.self) { !$0.comments.isEmpty }
    #expect(card.comments.map(\.body) == ["The front one"])
  }

  /// Moved to another list, a task and its comments are new ones: what's still on the screen is
  /// the comment as it was.
  // @feature:comments.reply-edit-delete
  // @feature:tasks.move
  @Test func aCommentChangedAsItsTaskMovesIsTheOneOnTheMovedTask() async throws {
    let s = try await started()
    let list = try #require(await s.createList("Errands"))
    let id = try #require(await s.add("Fix the bike", from: .today))
    s.comment(on: id, "The rear one")
    let shown = try #require(
      try await screen(s, .task(id), as: TaskCard.self) { !$0.comments.isEmpty }.comments.first)
    s.move([id], to: list)
    let there = try #require(
      try await screen(s, .list(list), as: ListScreen.self) { !$0.parts.flatMap(\.rows).isEmpty }
        .parts.flatMap(\.rows).first?.task.id)
    #expect(there != id)
    func says(_ right: @escaping ([String]) -> Bool) async throws -> [String] {
      try await screen(s, .task(there), as: TaskCard.self) { right($0.comments.map(\.body)) }
        .comments.map(\.body)
    }
    #expect(try await says { !$0.isEmpty } == ["The rear one"])
    s.edit(shown, on: id, "The front one", over: shown.body)
    #expect(try await says { $0 != ["The rear one"] } == ["The front one"])
    s.delete(shown, on: id)
    #expect(try await says(\.isEmpty) == [])
    s.undo(try #require(s.undoable))
    #expect(try await says { !$0.isEmpty } == ["The front one"])
    #expect(s.problem == nil)

    // One that's nowhere is said not to be found, never that it was deleted.
    s.delete(shown, on: "nowhere")
    await until { s.problem != nil }
    #expect(s.problem == "comment_gone")
    #expect(s.undoable?.kind != "commentDeleted")
    #expect(try await screen(s, .task(there), as: TaskCard.self).comments.count == 1)
    // An edit of it keeps what was typed.
    s.problem = nil
    s.edit(shown, on: "nowhere", "The spare one", over: shown.body)
    await until { s.problem != nil }
    #expect(s.problem == "comment_gone")
    #expect(s.unsavedComments.map(\.text) == ["The spare one"])

    // One that failed as the task moved is open again on the moved one.
    s.unsavedComments = []
    s.edit(shown, on: id, "The left one", over: shown.body)
    s.noted(.done(call: ["call": "comment", "id": .string(shown.id), "change": "edit"], error: "storage"))
    let moved = try await screen(s, .task(there), as: TaskCard.self) { $0.former?.contains(id) == true }
    let now = try #require(moved.comments.first)
    #expect(now.id != shown.id)
    let kept = try #require(moved.unsaved(of: now, in: s.unsavedComments))
    #expect(kept.text == "The left one" && kept.over == shown.body)
    s.reopened(kept)
    #expect(s.unsavedComments.isEmpty)
  }

  // @feature:comments.reply-edit-delete
  @Test func aCommentsChangeThatFailsSaysSoAndLosesNothing() async throws {
    let s = try await started()
    let id = try #require(await s.add("Fix the bike", from: .today))
    s.comment(on: id, "The rear one")
    let shown = try #require(
      try await screen(s, .task(id), as: TaskCard.self) { !$0.comments.isEmpty }.comments.first)
    func fails(_ change: String, _ comment: String, _ error: String = "storage") {
      s.problem = nil
      s.noted(
        .done(
          call: ["call": "comment", "id": .string(comment), "change": .string(change)],
          error: error))
    }
    // Another comment's failure leaves this one's Undo.
    s.delete(shown, on: id)
    let done = try #require(s.undoable)
    #expect(done.kind == "commentDeleted")
    fails("delete", "another")
    #expect(s.undoable == done && s.problem == "comment_unsaved")
    fails("delete", shown.id)
    #expect(s.undoable == nil && s.problem == "comment_unsaved")

    // The Undo that failed stays offered, unless there's nothing to put back.
    s.undo(done)
    #expect(s.undoable == nil)
    fails("restore", shown.id)
    #expect(s.undoable == done && s.problem == "comment_unsaved")
    s.undo(done)
    fails("restore", shown.id, "comment_gone")
    #expect(s.undoable == nil && s.problem == "comment_gone")

    s.edit(shown, on: id, "The front one", over: shown.body)
    fails("edit", shown.id)
    #expect(s.unsavedComments.map(\.text) == ["The front one"])
    #expect(s.unsavedComments.map(\.over) == [shown.body])
    // The next account doesn't get it.
    s.close()
    #expect(s.unsavedComments.isEmpty)
  }

  @Test func aCommentsEditKeepsWhatCameIntoItMeanwhile() async throws {
    let s = try await started()
    let id = try #require(await s.add("Fix the bike", from: .today))
    s.comment(on: id, "Tyre\nBell\nLamp")
    var card = try await screen(s, .task(id), as: TaskCard.self) { !$0.comments.isEmpty }
    let opened = try #require(card.comments.first)
    // Another device adds a line while this one's edit is open.
    s.edit(opened, on: id, "Tyre\nBell\nLamp\nLock", over: opened.body)
    card = try await screen(s, .task(id), as: TaskCard.self) {
      $0.comments.first?.body.hasSuffix("Lock") == true
    }
    s.edit(opened, on: id, "Front tyre\nBell\nLamp", over: opened.body)
    card = try await screen(s, .task(id), as: TaskCard.self) {
      $0.comments.first?.body.hasPrefix("Front") == true
    }
    #expect(card.comments.map(\.body) == ["Front tyre\nBell\nLamp\nLock"])
  }

  @Test func aListIsShownAsThisDeviceChose() async throws {
    let s = try await started()
    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    let home = try #require(await s.createList("Home"))
    for title in ["Pears", "Apples", "Quinces !high"] { await s.add(title, from: .list(home)) }
    let done = try #require(await s.add("Plums", from: .list(home)))
    s.complete([done])

    let page = Listing(home, s.hub, kept: kept)
    var titles: [String] {
      page.shown.model?.parts.flatMap(\.rows).map(\.task.title) ?? []
    }
    // As the page's `.task(id:)` does it.
    func shows(_ wanted: [String]) async {
      let run = Task { await page.run() }
      await until { titles == wanted }
      #expect(titles == wanted)
      run.cancel()
      await run.value
    }
    await shows(["Pears", "Apples", "Quinces"])
    #expect(page.shown.model?.options.changed == [])
    page.choose("sort", "title")
    await shows(["Apples", "Pears", "Quinces"])
    page.choose("dir", "desc")
    page.choose("group", "none")
    await shows(["Quinces", "Pears", "Apples"])
    page.showsDone = true
    await shows(["Quinces", "Pears", "Apples", "Plums"])
    // A change on the page as chosen reaches it.
    let run = Task { await page.run() }
    await s.add("Zucchini", from: .list(home))
    await until { titles.first == "Zucchini" }
    #expect(titles.first == "Zucchini")
    run.cancel()
    await run.value

    // Kept, for the next start and, once said, for other lists.
    #expect(Listing(home, s.hub, kept: kept).look == page.look)
    page.useForNewLists()
    let work = try #require(await s.createList("Work"))
    let other = Listing(work, s.hub, kept: kept)
    let second = Task { await other.run() }
    await until { other.shown.model != nil }
    #expect(other.shown.model?.options.sort == "title")
    second.cancel()
    await second.value

    page.reset()
    await shows(["Zucchini", "Quinces", "Pears", "Apples", "Plums"])
    #expect(s.problem == nil)
  }

  // @feature:board.column-width
  @Test func aBoardsColumnsAreAsWideAsChosen() async throws {
    let s = try await started()
    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    let home = try #require(await s.createList("Home"))
    s.setLayout(home, to: "board")
    let page = Listing(home, s.hub, kept: kept)
    // As the page's `.task(id:)` does it, until its options are as wanted.
    func options(_ page: Listing<ListScreen>, _ wanted: (ListOptions) -> Bool) async throws
      -> ListOptions
    {
      let run = Task { await page.run() }
      await until { page.shown.model.map { $0.isBoard && wanted($0.options) } == true }
      run.cancel()
      await run.value
      return try #require(page.shown.model?.options)
    }
    var o = try await options(page) { _ in true }
    #expect(page.columnWidth(o) == 320)

    // While it's held only the columns move, and no further than they can.
    let before = page.look
    page.dragColumnWidth(5000)
    #expect(page.columnWidth(o) == 640 && page.look == before)
    page.dragColumnWidth(440)
    page.keepColumnWidth()
    #expect(page.columnWidth(o) == 440 && page.look != before)
    o = try await options(page) { $0.columnWidth == 440 }
    #expect(o.columnWidth == 440 && o.changed == ["columnWidth"])
    #expect(Listing(home, s.hub, kept: kept).look == page.look)

    // Another board's is its own, until it's said for new lists.
    let work = try #require(await s.createList("Work"))
    s.setLayout(work, to: "board")
    let other = Listing(work, s.hub, kept: kept)
    #expect(try await options(other) { _ in true }.columnWidth == 320)
    page.useForNewLists()
    #expect(try await options(other) { $0.columnWidth == 440 }.columnWidth == 440)
    page.dragColumnWidth(240)
    page.keepColumnWidth()
    #expect(try await options(page) { $0.columnWidth == 240 }.changed == ["columnWidth"])
    page.reset()
    #expect(try await options(page) { $0.columnWidth == 440 }.changed == [])

    // As a list again it shows no width to say for others.
    page.dragColumnWidth(600)
    page.keepColumnWidth()
    s.setLayout(home, to: "list")
    let run = Task { await page.run() }
    await until { page.shown.model?.isBoard == false }
    page.useForNewLists()
    run.cancel()
    await run.value
    #expect(try await options(other) { _ in true }.columnWidth == 440)

    // Today's: the board has it, the page under it isn't another one for it.
    let today = Listing(today: s.hub, kept: kept)
    today.isBoard = true
    let rows = today.look.json
    today.dragColumnWidth(280)
    today.keepColumnWidth()
    #expect(today.look.json == rows && today.look.isChosen)
    let daily = Task { await today.run() }
    await until { today.board?.options.columnWidth == 280 }
    #expect(today.board?.options.columnWidth == 280)
    daily.cancel()
    await daily.value
    today.reset()
    #expect(!today.look.isChosen)
    #expect(s.problem == nil)
  }

  // @feature:views.options
  @Test func todayAndUpcomingAreShownAsThisDeviceChose() async throws {
    let s = try await started()
    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    await s.add("Pears today !low", from: .other)
    await s.add("Apples today !high", from: .other)
    await s.add("Quinces tomorrow #garden", from: .other)

    let page = Listing(today: s.hub, kept: kept)
    let titles = { page.shown.model?.groups.map { $0.rows.map(\.title) } ?? [] }
    var run = Task { await page.run() }
    await until { titles().first?.count == 2 }
    // Until chosen: by date, the most important first.
    #expect(titles() == [["Apples", "Pears"]])
    #expect(page.shown.model?.groups.first?.key.kind == "day")
    #expect(page.shown.model?.options.doneMode == "off")
    #expect(!page.isList && !page.look.isChosen)
    run.cancel()
    page.choose("group", "priority")
    page.choose("overdue", "bottom")
    page.showsDone = true
    run = Task { await page.run() }
    await until { titles() == [["Apples"], ["Pears"]] }
    #expect(titles() == [["Apples"], ["Pears"]])
    #expect(page.shown.model?.groups.first?.key.kind == "priority")
    #expect(page.shown.model?.options.doneMode == "section")
    #expect(page.shown.model?.options.overdue == .bottom)
    // A change on the page as chosen reaches it.
    await s.add("Plums today !high", from: .other)
    await until { titles().first?.count == 2 }
    #expect(titles().first?.count == 2)
    run.cancel()
    #expect(Listing(today: s.hub, kept: kept).look == page.look)
    page.choose("overdue", nil)
    page.reset()
    run = Task { await page.run() }
    await until { titles().count == 1 && page.shown.model?.options.overdue == .default }
    #expect(page.shown.model?.options.group == "due")
    #expect(page.shown.model?.options.sort == "priority")
    run.cancel()

    let later = Listing(upcoming: s.hub, kept: kept)
    var next = Task { await later.run() }
    await until { later.shown.model != nil }
    #expect(later.shown.model?.groups.isEmpty == false)
    next.cancel()
    later.choose("group", "tag")
    next = Task { await later.run() }
    await until { later.shown.model?.parts.isEmpty == false }
    #expect(later.shown.model?.parts.contains { $0.key.tag == "garden" } == true)
    #expect(later.shown.model?.groups.isEmpty == true)
    next.cancel()
    #expect(s.problem == nil)
  }

  /// Browse's favourites are this device's: five at most, one put on another's place swaps them, and
  /// one that opens nothing for now keeps its own.
  @Test func favouritesAreKeptHere() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home", icon: "lucide:house", color: "green"))
    let suite = "favourites \(UUID().uuidString)"
    let kept = try #require(UserDefaults(suiteName: suite))
    defer { kept.removePersistentDomain(forName: suite) }

    let mine = Favourites(kept: kept)
    var run = Task { await mine.run(s.hub) }
    await until { mine.shown != nil }
    #expect(mine.shown == [])
    let offered = mine.places.compactMap(\.choice?.value)
    #expect(offered.contains(home) && offered.contains("anytime") && offered.contains("someday"))
    #expect(!offered.contains("today"))
    run.cancel()

    mine.set(nil, to: home)
    mine.set(nil, to: "anytime")
    mine.set(nil, to: "anytime")
    #expect(mine.stored == [home, "anytime"])
    mine.set(home, to: "anytime")
    #expect(mine.stored == ["anytime", home])
    mine.set("anytime", to: "someday")
    mine.set(nil, to: "gone")
    run = Task { await mine.run(s.hub) }
    await until { mine.shown?.count == 2 }
    #expect(mine.shown?.map(\.value) == ["someday", home])
    #expect(mine.shown?.last?.name == "Home")
    run.cancel()

    for more in ["anytime", "assigned", "filter:a"] { mine.set(nil, to: more) }
    #expect(mine.stored.count == 6 && mine.full)
    mine.set(nil, to: "filter:b")
    #expect(!mine.has("filter:b"))
    #expect(Favourites(kept: kept).stored == mine.stored)
    mine.set("gone", to: nil)
    #expect(!mine.has("gone"))
    #expect(s.problem == nil)
  }

  /// What's put off is on Someday's page, the rest on Anytime's.
  @Test func whatWaitsIsOnSomeday() async throws {
    let s = try await started()
    await s.add("Learn the ukulele", from: .someday)
    await s.add("Fix the shelf", from: .anytime)
    let suite = "someday \(UUID().uuidString)"
    let kept = try #require(UserDefaults(suiteName: suite))
    defer { kept.removePersistentDomain(forName: suite) }
    for (page, only) in [(Gathering.someday, "Learn the ukulele"), (.anytime, "Fix the shelf")] {
      let list = Listing(page, s.hub, kept: kept)
      let run = Task { await list.run() }
      func titles() -> [String] { list.shown.model?.groups.flatMap(\.rows).map(\.title) ?? [] }
      await until { titles().contains(only) }
      #expect(titles().contains(only))
      #expect(!(titles().contains("Learn the ukulele") && titles().contains("Fix the shelf")))
      run.cancel()
    }
    #expect(s.problem == nil)
  }

  // @feature:tags.nested
  /// Tasks from every list: by a tag, by a saved filter, assigned to the user.
  @Test func tasksAreGatheredFromEveryList() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home", icon: "lucide:house", color: "green"))
    await s.add("Water the plants #garden !high", from: .list(home))
    await s.add("Sow the beans #garden/beds", from: .other)
    await s.add("Look into a standing desk", from: .other)

    let suite = "gathered \(UUID().uuidString)"
    let kept = try #require(UserDefaults(suiteName: suite))
    defer { kept.removePersistentDomain(forName: suite) }
    let page = Listing(.tag("garden"), s.hub, kept: kept)
    func titles() -> [String] { page.shown.model?.groups.flatMap(\.rows).map(\.title).sorted() ?? [] }
    var run = Task { await page.run() }
    await until { titles().count == 2 }
    #expect(titles() == ["Sow the beans", "Water the plants"])
    #expect(page.shown.model?.offersDone == true)
    #expect(page.shown.model?.tagColor?.picked == false)

    // One added there has the tag, and stands in the Inbox.
    await s.add("Prune the roses", from: .tag("garden"))
    await until { titles().count == 3 }
    #expect(titles().contains("Prune the roses"))
    #expect(
      page.shown.model?.groups.flatMap(\.rows).first { $0.title == "Prune the roses" }?.tags
        == ["garden"])
    run.cancel()

    // Its look is its own, and kept.
    page.choose("group", "list")
    run = Task { await page.run() }
    await until { (page.shown.model?.groups.count ?? 0) == 2 }
    #expect(page.shown.model?.groups.contains { $0.listName == "Home" } == true)
    run.cancel()
    #expect(Listing(.tag("garden"), s.hub, kept: kept).look == page.look)
    #expect(Listing(.tag("other"), s.hub, kept: kept).look != page.look)

    s.send(
      "lists", "saveFilter",
      [
        "draft": [
          "name": "Urgent", "tags": [], "tagsAll": false, "lists": [], "priorities": [3],
          "assignees": [], "start": [], "deadline": [], "status": "open",
        ]
      ])
    let browse = try await screen(s, .browse, as: Browse.self) { !$0.filters.isEmpty }
    let filter = try #require(browse.filters.first)
    let urgent = try await screen(s, .gathered(.filter(filter.id)), as: Gathered.self)
    #expect(urgent.name == "Urgent")
    #expect(urgent.groups.flatMap(\.rows).map(\.title) == ["Water the plants"])

    // Nobody to assign to in a local profile.
    let mine = try await screen(s, .gathered(.assigned), as: Gathered.self)
    #expect(mine.groups.flatMap(\.rows).isEmpty)
    #expect(!browse.smart.contains { $0.view == "assigned" })
    #expect(s.problem == nil)
  }

  /// Every list's notes, with their first lines; one added there is a note.
  @Test func notesHaveAPageOfTheirOwn() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    var draft = NewTask.Draft()
    draft.notes = "Router in the hall\nNew password in March"
    await s.add("Wi-Fi", from: .list(home), note: true, draft: draft)
    await s.add("Water the plants", from: .list(home))
    let id = try #require(await s.add("New note", from: .notes, note: true))

    let page = try await screen(s, .gathered(.notes), as: Gathered.self) {
      $0.groups.flatMap(\.rows).count == 2
    }
    #expect(page.groups.map(\.key.kind) == ["week"])
    #expect(page.nextChangeAt != nil)
    #expect(!page.offersDone && page.done.isEmpty)
    let rows = page.groups.flatMap(\.rows)
    #expect(rows.filter(\.isNote).count == 2)
    let wifi = rows.first { $0.title == "Wi-Fi" }
    #expect(wifi?.preview == ["Router in the hall", "New password in March"])
    #expect(wifi?.listId == home)
    #expect(rows.contains { $0.id == id })
    #expect(s.problem == nil)
  }

  @Test func anAreaHoldsListsAndShowsTheirTasks() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    await s.add("Water the plants", from: .list(home))
    let area = try #require(
      await s.createArea("Family", icon: "lucide:heart", color: "red", personal: "Mine"))
    // The first one is made for the lists there are.
    var browse = try await screen(s, .browse, as: Browse.self) { $0.areas.count == 2 }
    #expect(browse.areas.map(\.name) == ["Mine", "Family"])
    #expect(browse.areas.first?.lists.map(\.id) == [home])
    #expect(browse.headings)
    #expect(browse.areas.last?.mine == true)
    #expect(browse.areas.last?.place?.icon == .lucide("heart"))

    s.moveList(home, toArea: area)
    let page = try await screen(s, .list(area), as: ListScreen.self) {
      $0.parts.contains { $0.head?.id == home && !$0.rows.isEmpty }
    }
    #expect(page.area == true)
    #expect(page.parts.first { $0.head?.id == home }?.head?.kind == "sublist")

    // Written on its page, a task lands in the Inbox.
    let id = try #require(await s.add("Buy a gift", from: .area))
    let box = try #require(try await screen(s, .browse, as: Browse.self).inbox)
    let inbox = try await screen(s, .list(box.id), as: ListScreen.self) { !$0.parts.flatMap(\.rows).isEmpty }
    #expect(inbox.parts.flatMap(\.rows).map(\.id) == [id])

    s.editList(area, [.name("Us"), .color(nil)])
    s.moveArea(area, to: 0)
    browse = try await screen(s, .browse, as: Browse.self) { $0.areas.first?.name == "Us" }
    #expect(browse.areas.first?.color == nil)
    #expect(browse.areas.first?.movable?.at == 0)
    #expect(browse.areas.first?.movable?.last == false)
    #expect(browse.areas.first?.inside == ["Home"])

    // Its list stays, and goes to the area that's left.
    s.trashList(area)
    browse = try await screen(s, .browse, as: Browse.self) { !$0.areas.contains { $0.id == area } }
    #expect(browse.areas.flatMap(\.lists).map(\.id) == [home])
    // It's only shown there, for it's in none. Once moved in, it goes along with the area.
    let mine = try #require(browse.areas.first { $0.lists.contains { $0.id == home } }?.id)
    s.moveList(home, toArea: mine)
    _ = try await screen(s, .browse, as: Browse.self) { $0.areas.first?.inside == ["Home"] }
    s.archiveList(mine, withLists: true)
    browse = try await screen(s, .browse, as: Browse.self) { $0.areas.flatMap(\.lists).isEmpty }
    #expect(browse.areas.flatMap(\.lists).isEmpty)
    #expect(s.problem == nil)
  }

  // @feature:tasks.subtask-fold
  @Test func subtasksAreFoldedOnThisDeviceInEveryList() async throws {
    let s = try await started()
    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    let home = try #require(await s.createList("Home"))
    let trip = try #require(await s.add("Trip", from: .list(home)))
    _ = try await screen(s, .task(trip), as: TaskCard.self)
    s.addSubtask(of: trip, "Tickets")
    let page = Listing(home, s.hub, kept: kept)
    var rows: [ListScreen.Row] { page.shown.model?.parts.flatMap(\.rows) ?? [] }
    var run = Task { await page.run() }
    await until { rows.count == 2 }
    #expect(rows.map(\.task.title) == ["Trip", "Tickets"])
    #expect(rows.map(\.fold) == [false, nil])

    // As the page does: another look is another run.
    run.cancel()
    page.foldSubtasks(trip)
    #expect(page.look.listed?["foldedSubtasks"] == [.string(trip)])
    run = Task { await page.run() }
    await until { rows.count == 1 }
    #expect(rows.map(\.fold) == [true])
    run.cancel()

    // On this device, not in the list's own look; another list's page has it too.
    let other = Listing("other", s.hub, kept: kept)
    #expect(other.look.foldedSubtasks == [trip])
    other.foldSubtasks(trip)
    #expect(Listing(home, s.hub, kept: kept).look.foldedSubtasks.isEmpty)
    run = Task { await page.run() }
    await until { page.look.foldedSubtasks.isEmpty }
    run.cancel()
    run = Task { await page.run() }
    await until { rows.count == 2 }
    #expect(rows.map(\.fold) == [false, nil])
    run.cancel()
  }

  // @feature:lists.color-on-tasks
  @Test func aNewListIsMadeAsItsFormSays() async throws {
    let s = try await started()
    let area = try #require(await s.createArea("Family", icon: nil, color: nil, personal: "Mine"))
    let trips = try #require(await s.createList("Trips", color: "teal", layout: "board", into: area))
    s.editList(trips, [.marked(true)])
    let browse = try await screen(s, .browse, as: Browse.self) {
      $0.areas.flatMap(\.lists).first { $0.id == trips }?.marked == true
    }
    #expect(browse.areas.first { $0.id == area }?.lists.map(\.id) == [trips])
    #expect(try await screen(s, .list(trips), as: ListScreen.self).isBoard)
    #expect(s.problem == nil)
  }

  // @feature:areas.board
  @Test func anAreaIsABoardOfItsLists() async throws {
    let s = try await started()
    let area = try #require(await s.createArea("Family", icon: nil, color: nil, personal: "Mine"))
    let home = try #require(await s.createList("Home", into: area))
    let trips = try #require(await s.createList("Trips", color: "teal", into: area))
    await s.add("Loose", from: .list(home))
    s.addSection(to: home, name: "Doing")
    let list = try await screen(s, .list(home), as: ListScreen.self) {
      $0.parts.contains { $0.head != nil }
    }
    let doing = try #require(list.parts.compactMap(\.head?.id).first)
    await s.add("Paint", from: .section(doing, list: home))
    await s.add("Tickets", from: .list(trips))
    s.setLayout(area, to: "board")
    let page = try await screen(s, .list(area), as: ListScreen.self) { $0.isBoard }
    #expect(page.area == true)

    let board = try await screen(s, .areaBoard(area), as: AreaBoard.self) {
      $0.columns.map(\.open) == [2, 1]
    }
    #expect(board.columns.map(\.name) == ["Home", "Trips"])
    #expect(board.columns.map(\.color) == [nil, "teal"] && board.columns.allSatisfy { $0.more == 0 })
    func cards(_ column: AreaBoard.Column) -> [[String]] {
      column.parts.map { $0.cards.map(\.rows[0].task.title) }
    }
    #expect(board.columns.map(cards) == [[["Loose"], ["Paint"]], [["Tickets"]]])
    #expect(board.columns[0].parts.map(\.name) == [nil, "Doing"])
    #expect(board.columns.map { $0.parts.map(\.hasHeading) } == [[true, true], [false]])
    #expect(s.problem == nil)
  }

  // @feature:settings.templates
  // @feature:tasks.templates
  @Test func aTemplateIsRenamedUsedAndDeleted() async throws {
    let s = try await started()
    let home = try #require(
      await s.createList("Trip", icon: "lucide:plane", color: "teal"))
    s.addSection(to: home, name: "Before")
    await s.add("Pack", from: .list(home))
    let saved = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 2 }
    s.saveTemplate(saved, name: "Trip", look: ListLook())
    await until { s.undoable?.kind == "templateSaved" }
    #expect(s.undoable?.name == "Trip")
    var all = try await screen(s, .templates, as: Templates.self) { !$0.templates.isEmpty }
    let trip = try #require(all.templates.first)
    #expect(trip.icon == .lucide("plane") && trip.color == "teal" && trip.tasks == 1)

    s.renameTemplate(trip.id, to: "Weekend trip")
    all = try await screen(s, .templates, as: Templates.self) {
      $0.templates.first?.name == "Weekend trip"
    }
    let renamed = try #require(all.templates.first)
    let made = try #require(await s.createList(from: renamed))
    let list = try await screen(s, .list(made), as: ListScreen.self) { $0.lines.count == 2 }
    #expect(list.name == "Weekend trip" && list.icon == .lucide("plane") && list.color == "teal")
    #expect(list.parts.flatMap(\.rows).map(\.task.title) == ["Pack"])

    s.deleteTemplate(trip.id)
    await until { s.undoable?.kind == "templateDeleted" }
    _ = try await screen(s, .templates, as: Templates.self) { $0.templates.isEmpty }
    let gone = try #require(s.undoable)
    s.undo(gone)
    _ = try await screen(s, .templates, as: Templates.self) { $0.templates.count == 1 }
  }

  // @feature:views.completed-toggle
  @Test func finishedTasksStayInTheirPlaces() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    let first = try #require(await s.add("One", from: .list(home)))
    await s.add("Two", from: .list(home))
    s.complete([first])
    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    let page = Listing<ListScreen>(home, s.hub, kept: kept)
    func titles() -> [String] {
      page.shown.model?.parts.flatMap(\.rows).map(\.task.title) ?? []
    }
    func completed() -> Bool {
      page.shown.model?.parts.contains { $0.head?.kind == "completed" } == true
    }
    page.showsDone = true
    var run = Task { await page.run() }
    await until { completed() }
    #expect(completed())
    run.cancel()
    page.placesDone = true
    run = Task { await page.run() }
    defer { run.cancel() }
    await until { !completed() && titles().count == 2 }
    #expect(!completed())
    #expect(titles().sorted() == ["One", "Two"])
    #expect(Listing<ListScreen>(home, s.hub, kept: kept).placesDone)
  }

  // @feature:notes.notebook
  @Test func aNotebookHoldsNotesTheLastChangedFirst() async throws {
    // Notes sort by when they were changed, so the time goes on.
    let from = Date.now
    let s = session(clock: { Self.now.addingTimeInterval(Date.now.timeIntervalSince(from)) })
    await s.start()
    await s.startLocal()
    let ideas = try #require(await s.createList("Ideas", layout: "notebook"))
    let first = try #require(await s.add("Garden", from: .list(ideas)))
    let page = Listing<ListScreen>(ideas, s.hub, kept: .init(suiteName: UUID().uuidString)!)
    var run = Task { await page.run() }
    defer { run.cancel() }
    func choose(_ option: String, _ value: JSON) {
      page.choose(option, value)
      run.cancel()
      run = Task { await page.run() }
    }
    func rows() -> [ListScreen.Row] { page.shown.model?.parts.flatMap(\.rows) ?? [] }
    await until { rows().count == 1 }
    // Written into a notebook it's a note.
    #expect(page.shown.model?.isNotebook == true && page.shown.model?.shape == "notebook")
    #expect(rows().map(\.task.isNote) == [true])

    s.note(rows()[0].task, "Beans\n\nPeas\nCorn\nKale")
    await until { rows().first?.description != nil }
    #expect(rows().first?.description == "Beans\nPeas\nCorn")
    await s.add("Attic", from: .list(ideas))
    await until { rows().count == 2 }
    #expect(rows().map(\.task.title) == ["Attic", "Garden"])

    // Its own view options, which it loses again as a list.
    choose("sort", "title")
    choose("dir", "desc")
    await until { rows().map(\.task.title) == ["Garden", "Attic"] }
    #expect(rows().map(\.task.title) == ["Garden", "Attic"])
    #expect(page.options?.sort == "title" && page.options?.dir == "desc")
    s.setLayout(ideas, to: "list")
    await until { page.shown.model?.isNotebook == false }
    #expect(page.options?.sort != "title" && page.shown.model?.shape == "list")
    s.convert([first], toNote: false)
    await until { rows().contains { !$0.task.isNote } }

    // Chosen as a list, they aren't the notebook's either.
    choose("sort", "title")
    await until { page.options?.sort == "title" }
    s.setLayout(ideas, to: "notebook")
    await until { page.shown.model?.isNotebook == true }
    #expect(page.options?.sort == "changed")
    #expect(s.problem == nil)
  }

  // @feature:board.columns
  // @feature:board.cards
  @Test func aListIsABoardWhoseCardsGoFromColumnToColumn() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    s.addSection(to: home, name: "Doing")
    _ = try await screen(s, .list(home), as: ListScreen.self) { $0.parts.contains { $0.head != nil } }
    s.addSection(to: home, name: "Later")
    var list = try await screen(s, .list(home), as: ListScreen.self) { $0.parts.count >= 2 }
    #expect(!list.isBoard)
    s.setLayout(home, to: "board")
    list = try await screen(s, .list(home), as: ListScreen.self) { $0.isBoard }
    #expect(list.isBoard && list.notify == nil)

    let sections = try await screen(s, .board(home), as: Board.self) { $0.columns.count == 2 }
    #expect(sections.hasSections)
    let heads = sections.columns.compactMap(sections.head)
    #expect(heads.map(\.name) == ["Doing", "Later"])
    #expect(heads.map(\.first) == [true, false] && heads.map(\.last) == [false, true])
    let doing = try #require(heads.first?.id)
    // The plus adds to the column nearest the middle: on a phone the one in view, on a tablet the
    // middle one of those beside each other.
    let later = heads.last?.id
    #expect(sections.section(at: 0, width: 0, gap: 12) == doing)
    #expect(sections.section(at: 180, width: 320, gap: 12) == doing)
    #expect(sections.section(at: 512, width: 320, gap: 12) == later)
    #expect(sections.section(at: 5000, width: 320, gap: 12) == later)
    #expect(sections.section(at: -200, width: 320, gap: 12) == doing)
    for title in ["One", "Two", "Three"] { await s.add(title, from: .section(doing, list: home)) }
    func cards(_ until: [[String]]) async throws -> Board {
      let at = try await screen(s, .board(home), as: Board.self) {
        $0.columns.map { $0.cards.map(\.rows[0].task.title) } == until
      }
      #expect(at.columns.map { $0.cards.map(\.rows[0].task.title) } == until)
      return at
    }
    var at = try await cards([["One", "Two", "Three"], []])
    #expect(at.columns.map(\.count) == [3, 0])
    let ids = at.columns[0].cards.map(\.id)
    // Where it is already.
    #expect(at.dropping(ids[0], in: at.columns[0], before: ids[1]) == nil)
    #expect(at.dropping(ids[2], in: at.columns[0]) == nil)
    #expect(at.dropping(ids[0], in: at.columns[0], before: ids[0]) == nil)

    s.drop(try #require(at.dropping(ids[2], in: at.columns[0], before: ids[0])), in: home)
    at = try await cards([["Three", "One", "Two"], []])
    s.drop(try #require(at.dropping(ids[0], in: at.columns[1])), in: home)
    at = try await cards([["Three", "Two"], ["One"]])
    s.drop(try #require(at.dropping(ids[2], in: at.columns[1], before: ids[0])), in: home)
    at = try await cards([["Two"], ["Three", "One"]])

    let page = Listing(home, s.hub, kept: try #require(UserDefaults(suiteName: UUID().uuidString)))
    let running = Task { await page.run() }
    defer { running.cancel() }
    await until { page.shown.model != nil }
    #expect(!at.options.cards)
    page.choose("cards", .bool(true))
    let model = BoardModel(list: home, s.hub)
    let showing = Task { await model.run(page.look) }
    defer { showing.cancel() }
    await until { model.shown?.options.cards == true }
    #expect(model.shown?.options.cards == true)
    // By priority a column says something about its tasks: nothing is let go in it.
    page.choose("group", .string("priority"))
    let grouped = try await screen(s, .board(home, page.look), as: Board.self)
    #expect(grouped.columns.map(\.key.kind) == ["group"])
    #expect(grouped.dropping(ids[0], in: grouped.columns[0], before: ids[2]) == nil)
    #expect(s.problem == nil)
  }

  // @feature:tasks.drag-reorder
  @Test func aTaskIsLetGoOnAnotherPartOfToday() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    await s.add("Water the plants today", from: .other)
    await s.add("Pay the rent today", from: .other)
    var look = ListLook()
    func today(_ until: @escaping (Today) -> Bool) async throws -> Today {
      try await screen(s, .view("today", look), until: until)
    }
    guard case .object(var view) = try await today({ _ in true }).options.view else {
      return #expect(Bool(false))
    }
    view["group"] = "list"
    look.view = .object(view)
    func titles(_ group: Today.Group) -> [String] { group.rows.map(\.title).sorted() }

    var at = try await today { $0.groups.first?.rows.count == 2 }
    #expect(at.takesDrops)
    let inbox = try #require(at.groups.first)
    let id = try #require(inbox.rows.first { $0.title == "Pay the rent" }).id
    // The list without tasks and This Evening are there for a drag, after the Inbox.
    #expect(at.empties(before: inbox).isEmpty)
    #expect(at.empties(before: nil).map(\.list?.name) == ["Home", nil])
    #expect(at.empties(before: nil).last?.part == .evening)

    s.drop(id, on: .evening)
    at = try await today { !$0.evening.isEmpty }
    #expect(at.evening.map(\.title) == ["Pay the rent"])
    #expect(s.undoable?.kind == "droppedToday" && s.undoable?.evening == true)
    #expect(at.empties(before: nil).map(\.list?.name) == ["Home"])

    s.drop(id, on: try #require(at.groups.first?.part))
    at = try await today { $0.evening.isEmpty }
    #expect(at.groups.map(titles) == [["Pay the rent", "Water the plants"]])
    #expect(s.undoable?.evening == false)
    s.undo(try #require(s.undoable))
    at = try await today { !$0.evening.isEmpty }
    s.drop(id, on: try #require(at.groups.first?.part))
    at = try await today { $0.evening.isEmpty }

    s.drop(id, on: try #require(at.empties(before: nil).first).part)
    at = try await today { $0.groups.count == 2 }
    #expect(at.groups.map(titles) == [["Water the plants"], ["Pay the rent"]])
    #expect(at.groups.last?.list?.listId == home)
    #expect(s.problem == nil)
  }

  // @feature:tasks.drag-reorder
  @Test func aTaskIsLetGoOnAnotherDayOfUpcoming() async throws {
    let s = try await started()
    await s.add("Call Ben tomorrow", from: .other)
    func upcoming(_ until: @escaping (Upcoming) -> Bool) async throws -> Upcoming {
      try await screen(s, .view("upcoming", ListLook()), until: until)
    }
    var at = try await upcoming { !$0.groups.isEmpty }
    let tomorrow = try #require(at.groups.first { !$0.rows.isEmpty })
    let id = try #require(tomorrow.rows.first).id
    #expect(at.takesDrops && tomorrow.part != nil)
    let free = at.groups.flatMap(at.empties) + at.empties(before: nil)
    #expect(free.map(\.kind).suffix(2) == [.later, .none])
    let day = try #require(free.first { ($0.days ?? 0) > 2 })
    #expect(day.group.date == day.date && day.group.part == day.part)

    s.drop(id, on: try #require(day.part))
    at = try await upcoming { $0.groups.contains { $0.date == day.date && !$0.rows.isEmpty } }
    #expect(at.groups.first { !$0.rows.isEmpty }?.date == day.date)
    // Its own day is free now.
    #expect((at.groups.flatMap(at.empties) + at.empties(before: nil)).contains { $0.date == tomorrow.date })

    s.drop(id, on: try #require(free.last?.part))
    // Without a date it isn't coming up any more.
    at = try await upcoming { $0.groups.allSatisfy(\.rows.isEmpty) }
    #expect(!at.groups.contains { !$0.rows.isEmpty })
    #expect(s.problem == nil)
  }

  // @feature:views.today-default
  @Test func todayIsByDateTheMostImportantFirstUntilChosenOtherwise() async throws {
    let s = try await started()
    await s.add("Water the plants today", from: .other)
    await s.add("Pay the rent today !high", from: .other)
    let titles: (Today) -> [String] = { $0.groups.flatMap(\.rows).map(\.title) }
    let today = try await screen(s, .view("today", ListLook()), as: Today.self) {
      titles($0).count == 2
    }
    #expect(today.options.group == "due" && today.options.sort == "priority")
    #expect(titles(today) == ["Pay the rent", "Water the plants"])
  }

  // @feature:views.smart-board
  @Test func aPageOfEveryListIsABoardWhoseCardsTakeAnothersTag() async throws {
    let s = try await started()
    await s.add("Call the plumber today #home", from: .other)
    await s.add("Send the invoice today #work", from: .other)
    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    let page = Listing(today: s.hub, kept: kept)
    #expect(!page.isBoard && page.boards == .today)
    page.isBoard = true
    page.choose("group", .string("tag"))
    var running = Task { await page.run() }
    await until { page.board != nil && page.shown.model != nil }
    // As the page does: a new choice is a new run.
    running.cancel()
    page.choose("group", .string("tag"))
    running = Task { await page.run() }
    defer { running.cancel() }
    func titles() -> [[String]] {
      page.board?.columns.map { $0.cards.map(\.rows[0].task.title) } ?? []
    }
    await until { page.board?.options.group == "tag" && titles().count == 2 }
    #expect(titles() == [["Call the plumber"], ["Send the invoice"]])
    let board = try #require(page.board)
    #expect(board.columns.map { $0.group?.tag } == ["home", "work"])
    #expect(page.options?.group == "tag")
    let card = board.columns[0].cards[0].id
    #expect(board.dropping(card, in: board.columns[0]) == nil)
    #expect(board.columns[1].takes)

    s.drop(try #require(board.dropping(card, in: board.columns[1])), on: .today)
    await until { titles().first?.count == 2 }
    #expect(titles().map(Set.init) == [["Call the plumber", "Send the invoice"]])
    #expect(s.problem == nil)

    // Kept on this device; notes have none.
    #expect(Listing(today: s.hub, kept: kept).isBoard)
    let notes = Listing(.notes, s.hub, kept: kept)
    notes.isBoard = true
    #expect(notes.boards == nil && !notes.isBoard)
  }

  @Test func upcomingAndATagAreBoards() async throws {
    let s = try await started()
    await s.add("Call the plumber tomorrow #home", from: .other)
    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    let upcoming = Listing(upcoming: s.hub, kept: kept)
    let tag = Listing(.tag("home"), s.hub, kept: kept)
    upcoming.isBoard = true
    tag.isBoard = true
    let first = Task { await upcoming.run() }
    let second = Task { await tag.run() }
    defer {
      first.cancel()
      second.cancel()
    }
    await until { upcoming.board != nil && tag.board != nil }
    for board in [upcoming.board, tag.board] {
      #expect(board?.columns.flatMap(\.cards).map(\.rows[0].task.title) == ["Call the plumber"])
    }
    #expect(s.problem == nil)
  }

  @Test func remindersComeUpAndAreDealtWith() async throws {
    let time = Clock(Self.now)
    let s = Session(
      keys: keys, folder: folder,
      locality: Locality(
        zone: "Europe/Berlin", language: "en", dayFirst: true, weekStartsOn: 1, inboxName: "Inbox"),
      clock: { time.now })
    await s.start()
    await s.startLocal()
    let tea = try #require(await s.add("Make tea today 10:00", from: .other))
    let call = try #require(await s.add("Call the bank today 10:05", from: .other))
    let bins = try #require(await s.add("Bins out tomorrow 18:00 every week", from: .other))
    for id in [tea, call, bins] { s.when(id, .reminder(minutes: 0, on: true, ofDeadline: false)) }
    var page = try await screen(s, .reminders(), as: RemindersPage.self) {
      $0.days.flatMap(\.reminders).count == 3
    }
    #expect(page.missed.isEmpty)
    #expect(page.days.map(\.today) == [true, false])
    #expect(page.days.first?.reminders.first?.subject?.title == "Make tea")
    #expect(page.days.first?.reminders.first?.time == "10:00")
    #expect(page.kinds.map(\.kind) == [.task, .repeat])
    #expect(page.nextChangeAt == Self.now.timeIntervalSince1970 * 1000 + 19 * 60_000)

    // The kinds chosen are kept.
    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    let list = RemindersList(s.hub, kept: kept)
    list.toggle(.repeat)
    let running = Task { await list.run() }
    await until { list.shown != nil }
    running.cancel()
    #expect(list.shown?.days.flatMap(\.reminders).map(\.id) == [bins])
    #expect(RemindersList(s.hub, kept: kept).kinds == [.repeat])

    time.now = Self.now.addingTimeInterval(30 * 60)
    s.tick()
    page = try await screen(s, .reminders(), as: RemindersPage.self) { $0.missed.count == 2 }
    #expect(page.missed.map(\.id) == [call, tea])
    #expect(page.missed.allSatisfy { !$0.seen && $0.today })
    s.seen(page.missed)
    page = try await screen(s, .reminders(), as: RemindersPage.self) { $0.missed.allSatisfy(\.seen) }
    #expect(page.missed.count == 2)

    s.done(page.missed[1].last)
    s.snooze(page.missed[0].last)
    page = try await screen(s, .reminders(), as: RemindersPage.self) { $0.missed.isEmpty }
    let next = try #require(page.days.first?.reminders.first)
    #expect(next.id == call)
    #expect(next.time == "10:26")
    #expect(next.note.said == "snoozedAt")

    // A time that was over when the task was made is missed at once.
    let late = try #require(await s.add("Water the fern today 09:00", from: .other))
    page = try await screen(s, .reminders(), as: RemindersPage.self) { !$0.missed.isEmpty }
    #expect(page.missed.map(\.id) == [late])
    #expect(s.problem == nil)
  }

  @Test func aListIsEditedCopiedArchivedAndDeleted() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home", icon: "lucide:house", color: "green"))
    await s.add("Water the plants", from: .list(home))
    s.editList(home, [.name("Flat"), .color("red")])
    let flat = try await screen(s, .list(home), as: ListScreen.self) { $0.name == "Flat" }
    #expect(flat.color == "red")
    #expect(flat.icon == .lucide("house"))
    s.editList(home, [.icon(.emoji("🏡")), .description("Keys at **number 4**")])
    let drawn = try await screen(s, .list(home), as: ListScreen.self) { $0.description != nil }
    #expect(drawn.icon == .emoji("🏡"))
    #expect(drawn.description == "Keys at **number 4**")
    #expect(drawn.name == "Flat")
    #expect(drawn.color == "red")
    // Typed while the form still had the text from before that one: both are there.
    s.editList(home, [.description("Bins on Monday", over: "")])
    let both = try await screen(s, .list(home), as: ListScreen.self) { $0.description != drawn.description }
    #expect(both.description == "Keys at **number 4**\nBins on Monday")
    // Back to the usual icon, and no description.
    s.editList(home, [.icon(nil), .description("")])
    let plain = try await screen(s, .list(home), as: ListScreen.self) { $0.description == nil }
    #expect(plain.icon == .usual)

    // The edit before it, still on its way, doesn't answer for it.
    s.editList(home, [.name("Flat")])
    let copy = try #require(await s.duplicateList(home, name: "Flat (copy)"))
    let copied = try await screen(s, .list(copy), as: ListScreen.self) { !$0.parts.flatMap(\.rows).isEmpty }
    #expect(copied.name == "Flat (copy)")
    #expect(copied.parts.flatMap(\.rows).map(\.task.title) == ["Water the plants"])

    s.archiveList(copy)
    await until { s.undoable?.kind == "listArchived" }
    #expect(s.undoable?.name == "Flat (copy)")
    #expect(s.undoable?.archived == true)
    s.trashList(home)
    await until { s.undoable?.kind == "listTrashed" }
    _ = try await screen(s, .browse, as: Browse.self) { $0.areas.flatMap(\.lists).isEmpty }
    s.undo(try #require(s.undoable))
    _ = try await screen(s, .browse, as: Browse.self) { $0.areas.flatMap(\.lists).map(\.id) == [home] }
    #expect(s.problem == nil)
  }

  @Test func whatWasJustTypedGoesAlongToAnotherList() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    let work = try #require(await s.createList("Work"))
    await s.add("Water the plants", from: .list(home))
    let list = try await screen(s, .list(home), as: ListScreen.self) {
      !$0.parts.flatMap(\.rows).isEmpty
    }
    let task = list.parts.flatMap(\.rows)[0].task
    s.checklist(task.id, .mode(true))
    _ = try await screen(s, .task(task.id), as: TaskCard.self) { $0.checklistMode }
    // As the card does it: all at once, with nothing waited for.
    s.note(task, "Not the cactus")
    s.checklist(task.id, .add("Fill the can"))
    s.addSubtask(of: task.id, "Buy soil")
    s.move([task.id], to: work)
    let moved = try await screen(s, .list(work), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).contains { $0.task.title == "Water the plants" }
    }
    let id = try #require(
      moved.parts.flatMap(\.rows).first { $0.task.title == "Water the plants" }?.task.id)
    let card = try await screen(s, .task(id), as: TaskCard.self) { !$0.subtasks.isEmpty }
    #expect(card.body.contains("Not the cactus"))
    #expect(card.checklist.map(\.text) == ["Fill the can"])
    #expect(card.subtasks.map(\.title) == ["Buy soil"])
    #expect(s.problem == nil)
  }

  // @feature:comments.add
  // @feature:attachments.add
  // @feature:tasks.move
  @Test func filesPickedStayWithATaskMovedFromItsListAndBack() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    let work = try #require(await s.createList("Work"))
    let id = try #require(await s.add("Water the plants", from: .list(home)))
    func only(_ list: String) async throws -> String {
      let list = try await screen(s, .list(list), as: ListScreen.self) { $0.parts.flatMap(\.rows).count == 1 }
      return list.parts.flatMap(\.rows)[0].task.id
    }
    /// The card as the app opens it.
    func open(_ id: String) async throws {
      let card = try await screen(s, .task(id), as: TaskCard.self) { $0.row.id == id }
      s.files.follow(card)
    }
    let photo = try #require(await s.files.take(Data([1]), name: "Can.jpg", type: "image/jpeg"))
    s.files.add([photo], toCommentOn: id)
    s.move([id], to: work)
    let there = try await only(work)
    #expect(there != id)
    try await open(there)
    #expect(s.files.comments == [there: CommentFiles(files: [photo])])

    await until { s.undoable != nil }
    s.undo(try #require(s.undoable))
    let back = try await only(home)
    #expect(back != there)
    try await open(back)
    #expect(s.files.comments == [back: CommentFiles(files: [photo])])
    #expect(s.problem == nil)
  }

  @Test func notesTypedOverOlderOnesKeepWhatCameInSince() async throws {
    let s = try await started()
    let id = try #require(await s.add("Shopping", from: .today))
    let task = try await screen(s, .task(id), as: TaskCard.self).row
    s.note(task, "milk")
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.body == "milk" }
    s.note(task, "milk\n\neggs")
    // Typed while the card still showed only the milk.
    s.note(task, "bread\n\nmilk", over: "milk")
    let card = try await screen(s, .task(id), as: TaskCard.self) { $0.body.contains("bread") }
    #expect(card.body == "bread\n\nmilk\n\neggs")
    #expect(s.problem == nil)
  }

  // @feature:tasks.templates
  @Test func aListIsMadeFromATemplate() async throws {
    let s = try await started()
    let trip = try #require(await s.createList("Trip", icon: "emoji:🏕️", color: "green"))
    await s.add("Pack the tent", from: .list(trip))
    let list = try await screen(s, .list(trip), as: ListScreen.self) {
      !$0.parts.flatMap(\.rows).isEmpty
    }
    s.saveTemplate(list, name: "Trip", look: ListLook())
    await until { s.undoable?.kind == "templateSaved" }
    #expect(s.undoable?.name == "Trip")
    let browse = try await screen(s, .browse, as: Browse.self) { $0.templates?.isEmpty == false }
    let template = try #require(browse.templates?.first)
    #expect(template.icon.flatMap(ListIcon.init(stored:)) == .emoji("🏕️"))
    #expect(template.color == "green")

    // Without a name of its own it takes the template's.
    let next = try #require(await s.createList("", template: template.id))
    let made = try await screen(s, .list(next), as: ListScreen.self) {
      !$0.parts.flatMap(\.rows).isEmpty
    }
    #expect(made.name == "Trip")
    #expect(made.parts.flatMap(\.rows).map(\.task.title) == ["Pack the tent"])
    #expect(s.problem == nil)
  }

  @Test func whatIsOverdueMovesToToday() async throws {
    let s = try await started()
    await s.add("Water the plants yesterday", from: .other)
    let late = try await screen(s, .today, as: Today.self) { !$0.overdue.isEmpty }
    #expect(late.reschedule == 1)
    s.reschedule(to: .today)
    let today = try await screen(s, .today, as: Today.self) { $0.overdue.isEmpty }
    #expect(today.groups.flatMap(\.rows).map(\.title) == ["Water the plants"])
  }

  @Test func aListThatIsGoneIsMissing() async throws {
    let s = try await started()
    let model = ScreenModel<ListScreen>(.list("nope"), s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    for _ in 0..<200 {
      if case .missing = model.shown { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("not missing: \(model.shown)")
  }

  // @feature:tasks.add-to-calendar
  @Test func aTaskWithADateIsAnEventForAnotherCalendar() async throws {
    let s = try await started()
    let id = try #require(await s.add("Call Grandma", from: .other))
    _ = try await screen(s, .task(id), as: TaskCard.self)
    #expect(await s.event(of: id) == nil)

    s.when(id, .quick("2026-11-11", evening: false))
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.when.chip?.start?.word == .tomorrow }
    let day = try #require(await s.event(of: id))
    #expect(day.title == "Call Grandma")
    #expect(day.allDay)
    // The date itself, wherever the phone is.
    for zone in ["Pacific/Auckland", "America/Los_Angeles", "Europe/Berlin"] {
      var own = Calendar(identifier: .gregorian)
      own.timeZone = try #require(TimeZone(identifier: zone))
      let text = try #require(await s.calendarText(of: id))
      let there = try #require(TaskEvent(id, text, own))
      let midnight = own.date(from: DateComponents(year: 2026, month: 11, day: 11))
      #expect(there.start == midnight)
      #expect(there.end == midnight)
    }

    s.when(id, .time("18:00", ofDeadline: false))
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.when.chip?.start?.time != nil }
    let timed = try #require(await s.event(of: id))
    #expect(!timed.allDay)
    #expect(timed.end > timed.start)
  }

  @Test func aCardChangesTitleNotesDatesPriorityAndChecklist() async throws {
    let s = try await started()
    let id = try #require(await s.add("Call Grandma", from: .today))
    let first = try await screen(s, .task(id), as: TaskCard.self)
    #expect(first.row.title == "Call Grandma")
    #expect(first.picker.quick.map(\.kind) == ["today", "evening", "tomorrow", "nextWeek"])

    s.retitle(first.row, "  Call Grandma back ")
    s.note(first.row, "Ask about **Sunday**")
    s.when(id, .quick("2026-11-11", evening: false))
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.when.chip?.start?.word == .tomorrow }
    s.when(id, .time("18:00", ofDeadline: false))
    s.when(id, .deadline("2026-11-20"))
    s.prioritise([id], 3)
    s.checklist(id, .mode(true))
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.checklistMode }
    s.checklist(id, .add("Buy flowers"))
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.checklist.count == 1 }
    s.checklist(id, .add("Charge the phone"))
    let card = try await screen(s, .task(id), as: TaskCard.self) { $0.checklist.count == 2 }
    try #require(card.checklist.count == 2)
    #expect(card.row.title == "Call Grandma back")
    #expect(card.body == "Ask about **Sunday**")
    #expect(card.when.chip?.start?.word == .tomorrow)
    #expect(card.when.chip?.start?.time == "18:00")
    #expect(card.when.chip?.deadline?.date == "2026-11-20")
    #expect(card.row.priority == 3)

    s.checklist(id, .move(line: card.checklist[0].id, to: 1))
    let turned = try await screen(s, .task(id), as: TaskCard.self) {
      $0.checklist.first?.text == "Charge the phone"
    }
    #expect(turned.checklist.map(\.text) == ["Charge the phone", "Buy flowers"])
    s.checklist(id, .move(line: card.checklist[0].id, to: 0))
    s.checklist(id, .tick(line: card.checklist[0].id, done: true))
    s.checklist(id, .edit(line: card.checklist[1].id, text: "Charge it"))
    let ticked = try await screen(s, .task(id), as: TaskCard.self) {
      $0.checklistDone.count == 1 && $0.checklist.first?.text == "Charge it"
    }
    #expect(ticked.checklistDone.map(\.text) == ["Buy flowers"])
    // @feature:tasks.checklist-swipe
    s.checklist(id, .delete(line: card.checklist[1].id))
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.checklist.isEmpty }
    let gone = try #require(s.undoable)
    #expect(gone.kind == "lineDeleted" && gone.canUndo)
    s.undo(gone)
    let back = try await screen(s, .task(id), as: TaskCard.self) { !$0.checklist.isEmpty }
    #expect(back.checklist.map(\.text) == ["Charge it"])
    s.checklist(id, .delete(line: card.checklist[1].id))
    s.when(id, .noStart)
    _ = try await screen(s, .task(id), as: TaskCard.self) {
      $0.when.chip?.start == nil && $0.when.chip?.deadline != nil
    }
    s.when(id, .quick("2026-11-11", evening: false))
    s.when(id, .clearTime)
    s.when(id, .clear)
    let cleared = try await screen(s, .task(id), as: TaskCard.self) {
      $0.checklist.isEmpty && $0.when.chip == nil
    }
    #expect(cleared.when.chip == nil)
    #expect(s.problem == nil)
  }

  // @feature:search.search
  // @feature:search.filters
  // @feature:search.recent
  @Test func searchFindsTasksListsAndFilters() async throws {
    let s = try await started()
    await s.createList("Website relaunch", color: nil)
    let first = try #require(await s.add("Call the dentist #health", from: .other))
    await s.add("Order the website photos", from: .other)

    // Nothing typed: the one opened last here comes first.
    let recent = try await screen(s, .search("", opened: [first]), as: SearchResults.self) {
      $0.tasks.count == 2
    }
    #expect(recent.recent)
    #expect(recent.tasks.first?.id == first)
    #expect(recent.tags == ["health"])

    let web = try await screen(s, .search("web"), as: SearchResults.self) { !$0.tasks.isEmpty }
    #expect(web.tasks.map(\.row.title) == ["Order the website photos"])
    #expect(web.tasks.first?.title.map(\.start) == [10])
    let list = try #require(web.lists.first)
    #expect(Browse.Place(list).name == "Website relaunch")

    let health = SearchResults.Filter(tag: "health")
    let tagged = try await screen(
      s, .search(SearchResults.query([health], "")), as: SearchResults.self)
    #expect(tagged.tasks.map(\.id) == [first])

    let status = try await screen(s, .search("web is:"), as: SearchResults.self)
    #expect(status.picking)
    #expect(status.options.map(\.token).sorted() == ["is:done", "is:open"])
    #expect(SearchResults.withoutTyped("web is:") == "web ")
    #expect(SearchResults.withoutTyped("is:") == "")

    // What was found stays while the next text is read.
    let finder = Finder(s.hub)
    let running = Task { await finder.run("web", opened: []) }
    for _ in 0..<500 where finder.found == nil { try await Task.sleep(for: .milliseconds(10)) }
    running.cancel()
    await running.value
    let next = Task { await finder.run("dentist", opened: []) }
    defer { next.cancel() }
    #expect(finder.found?.query == "web")
    for _ in 0..<500 where finder.found?.query != "dentist" {
      try await Task.sleep(for: .milliseconds(10))
    }
    #expect(finder.found?.tasks.map(\.id) == [first])
  }

  @Test func searchOffersTheCoresCommands() async throws {
    let s = try await started()
    let finder = Finder(s.hub)
    let reading = Task { await finder.readCommands() }
    defer { reading.cancel() }
    await until { !finder.commands.commands.isEmpty }
    let commands = finder.commands
    #expect(commands.commands.first == .newTask)
    #expect(commands.commands.contains(.go("inbox")))
    #expect(commands.commands.contains(.go("habits")))
    #expect(commands.commands.last == .settings)

    func label(_ command: SearchCommands.Command) -> String? {
      switch command {
      case .newTask: "New task"
      case .settings: "Open Settings"
      // A place the app has no page for is never offered.
      case .go(let place): place == "activity" ? nil : "Go to \(place)"
      }
    }
    #expect(commands.found("", label: label) == [])
    #expect(commands.found("gtoday", label: label) == [.go("today")])
    #expect(commands.found("settings", label: label) == [.settings])
    #expect(commands.found("groceries", label: label) == [])
    #expect(commands.found("go to", label: label).count == 6)
    // After a ">" only commands, all of them until there's more.
    #expect(SearchCommands.only(" >set"))
    #expect(!SearchCommands.only("a > b"))
    #expect(commands.found("> ", label: label).count == commands.commands.count - 1)
    #expect(commands.found(">set", label: label) == [.settings])
  }

  @Test func datesRepeatAndRemindersAreSetFromTheWhenSheet() async throws {
    let s = try await started()
    let id = try #require(await s.add("Water the plants", from: .other))
    let plain = try await screen(s, .task(id), as: TaskCard.self) { _ in true }
    #expect(plain.picker.draft)
    #expect(plain.picker.repeat == nil)

    let read = try #require(await s.reading("tomorrow 18:00"))
    #expect(read.start?.word == .tomorrow)
    #expect(read.start?.time == "18:00")
    #expect(await s.reading("tomorrow please") == nil)
    #expect(await s.reading("someday")?.someday == true)

    s.when(id, .typed("tomorrow 18:00"))
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.picker.start?.time == "18:00" }
    s.when(id, .repeat(.unit(.week)))
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.picker.repeat?.freq == .weekly }
    s.when(id, .repeat(.step(1)))
    s.when(id, .repeat(.end(.count)))
    let weekly = try await screen(s, .task(id), as: TaskCard.self) {
      $0.picker.repeat?.interval == 2 && $0.picker.repeat?.end == .count
    }
    #expect(weekly.picker.repeat?.left == 5)
    #expect(weekly.picker.repeat?.plain == false)

    let offered = weekly.reminderChoices
    let quarter = try #require(offered.chips.firstIndex(of: -15))
    #expect(offered.words[quarter].kind == .before)
    #expect(offered.words[quarter].amount == 15)
    s.when(id, .clearReminders(ofDeadline: false))
    s.when(id, .reminder(minutes: -15, on: true, ofDeadline: false))
    let reminded = try await screen(s, .task(id), as: TaskCard.self) {
      $0.reminders.map(\.minutes) == [-15]
    }
    #expect(reminded.reminders.first?.fires?.time == "17:45")

    // A reminder of one's own: two hours before, and not the quarter that's set.
    let due = try #require(offered.due)
    var wheel = ReminderWheel()
    let taken = try #require(await s.reminder(wheel, before: due, set: [-15]))
    #expect(taken.timed && !taken.canAdd)
    (wheel.amount, wheel.unit) = (2, 60)
    let own = try #require(await s.reminder(wheel, before: due, set: [-15]))
    #expect(own.minutes == -120 && own.canAdd)
    #expect(own.fires?.time == "16:00")
    (wheel.amount, wheel.unit) = (60, 60)
    #expect(await s.reminder(wheel, before: due, set: [])?.amount == 48)

    // A plain rule keeps nothing of that one.
    s.when(id, .repeat(.plain(.day, workdays: true)))
    _ = try await screen(s, .task(id), as: TaskCard.self) {
      $0.picker.repeat?.plain == true && $0.picker.repeat?.workdays == true
    }

    // How long it takes: one offered, one in words, none.
    #expect(weekly.picker.length.choices.map(\.minutes).contains(60))
    s.when(id, .length(60))
    let hour = try await screen(s, .task(id), as: TaskCard.self) { $0.picker.length.picked != nil }
    #expect(hour.picker.length.ends == "19:00" && !hour.picker.length.other)
    s.when(id, .lengthTyped("1h 15m"))
    let own75 = try await screen(s, .task(id), as: TaskCard.self) { $0.picker.length.other }
    #expect(own75.picker.length.ends == "19:15")
    s.when(id, .length(nil))
    _ = try await screen(s, .task(id), as: TaskCard.self) { $0.picker.length.picked == nil }

    s.when(id, .repeat(.unit(nil)))
    let once = try await screen(s, .task(id), as: TaskCard.self) { $0.picker.repeat == nil }
    #expect(once.picker.start?.time == "18:00")
    #expect(s.problem == nil)
  }

  /// The page as text: `# name` for a heading, `-` for a subtask.
  private func page(_ lines: [ListScreen.Line]) -> [String] {
    lines.map { line in
      if let row = line.row { return (row.depth > 0 ? "- " : "") + row.task.title }
      return line.head.map { "# " + ($0.name ?? $0.kind) } ?? "~"
    }
  }

  /// What a held task's menu offers.
  @Test func aTaskGoesIntoAnotherSectionOfItsListAndOutOfIt() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    let task = try #require(await s.add("Paint the door", from: .list(home)))
    func sections() -> [TaskCard.Section] {
      let lists = s.browse.shown.model?.areas.flatMap(\.lists) ?? []
      return lists.first { $0.id == home }?.sections ?? []
    }
    func offered() -> [String] { sections().map(\.name) }
    #expect(offered().isEmpty)
    s.addSection(to: home, name: "Kitchen")
    await until { offered() == ["Kitchen"] }
    s.addSection(to: home, name: "Bath")
    await until { offered() == ["Kitchen", "Bath"] }
    #expect(offered() == ["Kitchen", "Bath"])
    let bath = try #require(sections().last?.id)
    func place(_ name: String?) async throws -> Bool {
      try await screen(s, .task(task), as: TaskCard.self) { $0.section?.name == name }
        .section?.name == name
    }
    s.move([task], to: home, section: bath)
    #expect(try await place("Bath"))
    s.move([task], to: home, section: nil)
    #expect(try await place(nil))
    #expect(s.problem == nil)
  }

  @Test func sectionsAreAddedRenamedMovedAndDeleted() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    func names(_ until: [String]) async throws -> ListScreen {
      let at = try await screen(s, .list(home), as: ListScreen.self) {
        $0.parts.compactMap(\.head?.name) == until
      }
      #expect(at.parts.compactMap(\.head?.name) == until)
      return at
    }
    s.addSection(to: home, name: "Kitchen")
    _ = try await names(["Kitchen"])
    s.addSection(to: home, name: "Bath")
    let two = try await names(["Kitchen", "Bath"])
    #expect(two.canAddSection)
    #expect(two.parts.compactMap(\.head?.first) == [true, false])
    #expect(two.parts.compactMap(\.head?.last) == [false, true])
    let bath = try #require(two.parts.last?.head?.id)
    s.moveSection(bath, up: true)
    _ = try await names(["Bath", "Kitchen"])
    s.renameSection(bath, to: "Bathroom")
    _ = try await names(["Bathroom", "Kitchen"])
    s.deleteSection(bath)
    _ = try await names(["Kitchen"])
    await until { s.undoable?.kind == "sectionDeleted" }
    s.undo(try #require(s.undoable))
    _ = try await names(["Bathroom", "Kitchen"])
    #expect(s.problem == nil)
  }

  @Test func aTaskIsDraggedWithinItsListAndToASection() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    for title in ["One", "Two", "Three"] { await s.add(title, from: .list(home)) }
    s.addSection(to: home, name: "Later")
    var at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 4 }
    #expect(page(at.lines) == ["One", "Two", "Three", "# Later"])

    /// Lets go of line `from` before line `to`; the page as it's shown at once is the core's too.
    func drag(_ from: Int, before to: Int) async throws -> Drop {
      let (drop, then) = try #require(at.dropping(from, before: to, of: at.lines))
      s.drop(drop, in: home)
      at = try await screen(s, .list(home), as: ListScreen.self) { page($0.lines) == page(then) }
      #expect(page(at.lines) == page(then))
      return drop
    }
    // Where it is already: nothing.
    #expect(at.dropping(0, before: 0, of: at.lines) == nil)
    #expect(at.dropping(0, before: 1, of: at.lines) == nil)
    // A heading isn't dragged.
    #expect(at.dropping(3, before: 0, of: at.lines) == nil)

    let two = try #require(at.lines[1].row?.id)
    #expect(try await drag(2, before: 1).place == .before(two))
    #expect(page(at.lines) == ["One", "Three", "Two", "# Later"])
    #expect(try await drag(0, before: 3).place == .end)
    #expect(page(at.lines) == ["Three", "Two", "One", "# Later"])
    // Under the heading of a section without tasks.
    #expect(try await drag(0, before: 4).part.hasPrefix("sec:"))
    #expect(page(at.lines) == ["Two", "One", "# Later", "Three"])
    #expect(try await drag(1, before: 3).place != .end)
    #expect(page(at.lines) == ["Two", "# Later", "One", "Three"])
    // The last one without a section, and back above the heading.
    #expect(try await drag(0, before: 4).place == .end)
    #expect(page(at.lines) == ["# Later", "One", "Three", "Two"])
    #expect(try await drag(2, before: 0).part == "none")
    #expect(page(at.lines) == ["Three", "# Later", "One", "Two"])
    #expect(s.problem == nil)
  }

  @Test func aDraggedTaskTakesItsSubtasksAlong() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    for title in ["Paint", "Shop", "Rest"] { await s.add(title, from: .list(home)) }
    s.addSection(to: home, name: "Later")
    var at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 4 }
    let paint = try #require(at.lines[0].row?.id)
    s.addSubtask(of: paint, "Tape")
    s.addSubtask(of: paint, "Roller")
    at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 6 }
    #expect(page(at.lines) == ["Paint", "- Tape", "- Roller", "Shop", "Rest", "# Later"])
    #expect(!at.drags(at.lines[1]))

    // Every place it can be let go: a subtask stays under its task, nothing is lost.
    for from in at.lines.indices {
      for to in 0...at.lines.count {
        guard let (drop, then) = at.dropping(from, before: to, of: at.lines) else { continue }
        #expect(then.count == at.lines.count)
        let task = try #require(then.firstIndex { $0.row?.id == paint })
        #expect(page(Array(then[task...(task + 2)])) == ["Paint", "- Tape", "- Roller"])
        #expect(Set(then[task...(task + 2)].map(\.part)).count == 1)
        #expect(then.first { $0.row?.id == drop.id }?.part == drop.part)
      }
    }
    // Between a task and its subtasks there's no place: it goes after them.
    let (between, _) = try #require(at.dropping(4, before: 1, of: at.lines))
    #expect(between.place == .before(try #require(at.lines[3].row?.id)))

    let (drop, then) = try #require(at.dropping(0, before: 6, of: at.lines))
    #expect(page(then) == ["Shop", "Rest", "# Later", "Paint", "- Tape", "- Roller"])
    s.drop(drop, in: home)
    at = try await screen(s, .list(home), as: ListScreen.self) { page($0.lines) == page(then) }
    #expect(page(at.lines) == page(then))
    #expect(s.problem == nil)
  }

  @Test func theEndOfPinnedAndTheTopOfTheOthersAreTwoPlaces() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    for title in ["One", "Two", "Three"] { await s.add(title, from: .list(home)) }
    s.addSection(to: home, name: "Later")
    var at = try await screen(s, .list(home), as: ListScreen.self) { $0.lines.count == 4 }
    s.pin([try #require(at.lines[0].row?.id)])
    s.pin([try #require(at.lines[1].row?.id)])
    at = try await screen(s, .list(home), as: ListScreen.self) {
      $0.parts.first?.key == "pinned" && $0.parts.first?.rows.count == 2
    }
    #expect(Array(page(at.lines).suffix(3)) == ["~", "Three", "# Later"])
    #expect(!at.drags(at.lines[3]))

    func drag(_ from: Int, before to: Int, shows: [String]) async throws -> Drop {
      let (drop, _) = try #require(at.dropping(from, before: to, of: at.lines))
      s.drop(drop, in: home)
      at = try await screen(s, .list(home), as: ListScreen.self) { page($0.lines) == shows }
      #expect(page(at.lines) == shows)
      return drop
    }
    // Below the last pinned one it stays pinned.
    let pinned = page(at.lines)
    let swapped = [pinned[0], pinned[2], pinned[1]] + pinned[3...]
    let end = try await drag(1, before: 3, shows: swapped)
    #expect(end.part == "pinned" && end.place == .end)
    // Below the gap it isn't; so too while no other task is without a section.
    _ = try await drag(4, before: 6, shows: Array(swapped[0...3]) + ["# Later", "Three"])
    #expect(at.dropping(2, before: 3, of: at.lines) == nil)
    let loose = try #require(at.dropping(2, before: 4, of: at.lines)).0
    #expect(loose.part == "none")
    // A section's task let go right above its heading leaves it, and isn't pinned.
    let back = try await drag(5, before: 4, shows: swapped)
    #expect(back.part == "none")
    #expect(s.problem == nil)
  }

  @Test func aDropInASortedListTakesItsNeighboursPriority() async throws {
    let s = try await started()
    let home = try #require(await s.createList("Home"))
    for title in ["Bills !high", "Shelves", "Zinnias"] { await s.add(title, from: .list(home)) }
    let page = Listing<ListScreen>(home, s.hub, kept: .init(suiteName: UUID().uuidString)!)
    let running = Task { await page.run() }
    await until { page.shown.model?.lines.count == 3 }
    running.cancel()
    page.choose("sort", "priority")
    let again = Task { await page.run() }
    defer { again.cancel() }
    await until { page.shown.model?.options.sort == "priority" }
    var at = try #require(page.shown.model)
    #expect(self.page(at.lines) == ["Bills", "Shelves", "Zinnias"])
    let (drop, _) = try #require(at.dropping(2, before: 0, of: at.lines))
    s.drop(drop, in: home)
    await until { s.undoable?.kind == "droppedPriority" }
    #expect(s.undoable?.level == at.lines[0].row?.task.priority)

    // By title there's nowhere else to go.
    again.cancel()
    page.choose("sort", "title")
    let last = Task { await page.run() }
    defer { last.cancel() }
    await until { page.shown.model?.options.sort == "title" }
    at = try #require(page.shown.model)
    #expect(at.dropping(2, before: 0, of: at.lines) == nil)
  }

  @Test func upcomingGroupsTheWeekByDay() async throws {
    let s = try await started()
    for text in ["Dentist tomorrow 08:30", "Fix the bike light tomorrow", "Taxes in 3 weeks", "No date"] {
      await s.add(text, from: .other)
    }
    let up = try await screen(s, .upcoming, as: Upcoming.self) {
      $0.groups.reduce(0) { $0 + $1.rows.count } >= 3
    }
    #expect(up.groups.map(\.kind) == [.day, .later])
    #expect(up.groups.first?.days == 1)
    #expect(up.groups.first?.rows.count == 2)

    // The week over it counts them, tomorrow's wherever the week ends.
    let tomorrow = try #require(up.groups.first?.date)
    let week = try await screen(s, .week(tomorrow), as: Week.self)
    #expect(week.days.count == 7)
    #expect(week.days.first?.date == week.from)
    let day = try #require(week.days.first { $0.date == tomorrow })
    #expect(day.planned == 2)
    #expect(day.listed)
    #expect(!day.today)
    let now = try await screen(s, .week(nil), as: Week.self)
    #expect(now.days.first(where: \.today)?.planned == 0)
  }
}

/// A clock the test moves.
private final class Clock: @unchecked Sendable {
  private let lock = NSLock()
  private var at: Date
  init(_ now: Date) { at = now }
  var now: Date {
    get { lock.withLock { at } }
    set { lock.withLock { at = newValue } }
  }
}
