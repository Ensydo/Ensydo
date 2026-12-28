import Foundation
import Testing

@testable import EnsydoKit

#if canImport(FoundationNetworking)
  import FoundationNetworking
#endif

/// Bringing tasks along from other apps, over the real core.
@MainActor
struct ImportTests {
  private let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)

  private func session() async -> Session {
    let s = Session(keys: MemoryKeys(), folder: folder.appendingPathComponent("app"))
    await s.start()
    await s.startLocal()
    return s
  }

  private func wait(_ what: String, _ there: () -> Bool) async throws {
    for _ in 0..<1000 {
      if there() { return }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("never: \(what)")
  }

  private func lists(_ s: Session) -> [String] {
    (s.browse.shown.model?.areas ?? []).flatMap(\.lists).map(\.name).sorted()
  }

  private func file(_ name: String, _ data: Data) throws -> URL {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let url = folder.appendingPathComponent(name)
    try data.write(to: url)
    return url
  }

  private static let ticktick = """
    "Date: 2026-10-14+0000"
    "Version: 7.1"
    "Status: 
    0 Normal
    1 Completed
    2 Archived"
    "Folder Name","List Name","Title","Kind","Tags","Content","Is Check list","Start Date","Due Date","Reminder","Repeat","Priority","Status","Created Time","Completed Time","Order","Timezone","Is All Day","Is Floating","Column Name","Column Order","View Mode","taskId","parentId"
    "Home","🛒Groceries","Milk","TEXT","shop, weekly","Oat, please","N","","2026-10-20T07:30:00+0000","","","5","0","2026-10-01T10:00:00+0000","","-100","Europe/Berlin","false","false","To buy","1","kanban","t1",""
    "Home","🛒Groceries","Bread","TEXT","","","N","","","","","1","0","2026-10-01T10:00:00+0000","","200","Europe/Berlin","true","false","","","list","t2",""
    "","Work","Report","TEXT","","","N","","","","","3","0","","","6","UTC","false","false","","","list","t4",""
    """

  private static let google = """
    {"kind":"tasks#taskLists","items":[{"kind":"tasks#taskList","id":"MDE","title":"Trips",
    "items":[{"kind":"tasks#task","id":"b2","title":"Book flights","position":"00000000000000000001",
    "status":"needsAction","due":"2026-11-14T00:00:00.000Z"}]}]}
    """

  // @feature:import.ticktick
  // @feature:import.merge-choice
  // @feature:import.progress
  @Test func aTickTickBackupComesInAsChosen() async throws {
    let s = await session()
    #expect(await s.createList("Groceries") != nil)
    try await wait("the list here") { lists(s).contains("Groceries") }
    let i = s.importer
    i.show(.ticktick)
    await i.open([try file("backup.csv", Data(Self.ticktick.utf8))], .ticktick)
    let page = try #require(i.picked)
    let found = try #require(page.found)
    #expect(found.lists.map(\.name) == ["Groceries", "Work"])
    #expect(found.lists[0].icon == "emoji:🛒")
    #expect(found.folders.map(\.name) == ["Home", nil])
    #expect(page.choices == [.keep, .keep] && page.tasks == 3)
    #expect(page.clashes.map(\.name) == ["🛒Groceries"])

    // A list left out isn't asked about, and all left out is nothing to import.
    i.choose(.omit, for: 0)
    #expect(i.picked?.clashes == [] && i.picked?.tasks == 1)
    i.choose(.omit, for: 1)
    #expect(i.picked?.any == false)
    await i.importFiles(personal: "Personal")
    #expect(i.ended == nil && i.picked?.found != nil)

    i.choose(.keep, for: 0)
    i.merge(page.clashes[0].key, true)
    await i.importFiles(personal: "Personal")
    #expect(i.running == nil)
    #expect(i.ended == .init(source: .ticktick, lists: 0, tasks: 2, error: nil, into: nil))
    #expect(i.picked?.found == nil)
    #expect(s.problem == nil)
    #expect(lists(s).filter { $0 == "Groceries" }.count == 1)
    #expect(!lists(s).contains("Work"))
    // It's no step of Get started any more.
    try await wait("the step") {
      s.first.screen?.begun == true
        && s.first.screen?.steps.contains { $0.id == "import" && $0.isOpen } == false
    }

    // Picking again puts the last import's end away.
    await i.open([try file("photo.csv", Data([0xff, 0xd8, 0xff]))], .ticktick)
    #expect(i.ended == nil)
    #expect(i.picked?.found?.errors == [.init(file: "photo.csv", error: "notIt")])
    i.show(.ics)
    #expect(i.picked == .init(source: .ics))
    s.close()
    #expect(i.picked == nil)
  }

  // @feature:import.google-tasks
  @Test func aTakeoutsZipIsReadAsItIs() async throws {
    let s = await session()
    let zip = Self.zip([
      ("Takeout/archive_browser.html", "<html>"), ("Takeout/x.json", "{}"),
      ("Takeout/Aufgaben/Aufgaben.json", Self.google),
    ])
    await s.importer.open([try file("takeout.zip", zip)], .google)
    #expect(s.importer.picked?.found?.lists.map(\.name) == ["Trips"])
    await s.importer.importFiles(personal: "Personal")
    #expect(s.importer.ended?.lists == 1 && s.importer.ended?.tasks == 1)
    try await wait("the list") { lists(s).contains("Trips") }

    // The file alone is read as well; a broken zip and one without tasks aren't exports.
    await s.importer.open([try file("Tasks.json", Data(Self.google.utf8))], .google)
    #expect(s.importer.picked?.found?.tasks == 1)
    for broken in [Data(zip.dropLast(30)), Self.zip([("a.txt", "a")]), Self.zip([])] {
      await s.importer.open([try file("other.zip", broken)], .google)
      #expect(
        s.importer.picked?.found?.errors == [.init(file: "other.zip", error: "notIt")])
    }
  }

  // @feature:import.ics
  @Test func severalCalendarFilesAreSeveralLists() async throws {
    let s = await session()
    let fixtures = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
      .appendingPathComponent("../../../../web/src/lib/test-fixtures").standardizedFileURL
    let events = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Party\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"
    await s.importer.open(
      ["nextcloud-tasks.ics", "thunderbird.ics"].map(fixtures.appendingPathComponent)
        + [try file("events.ics", Data(events.utf8)), folder.appendingPathComponent("gone.ics")],
      .ics)
    let found = try #require(s.importer.picked?.found)
    #expect(found.lists.count == 2 && found.lists[0].name == "Haushalt")
    #expect(
      found.errors == [
        .init(file: "events.ics", error: "noTasks"), .init(file: "gone.ics", error: "notIt"),
      ])
    await s.importer.importFiles(personal: "Personal")
    #expect(s.importer.ended?.lists == 2 && s.importer.ended?.tasks == found.tasks)
  }

  // @feature:import.text
  @Test func pastedTextIsReadAndAdded() async throws {
    let s = await session()
    let i = s.importer
    i.type("# Party\n## Food\n- [ ] Cake tomorrow #sweet !high\n  - [x] Candles\n## Music\n- Playlist")
    try await wait("the preview") { i.pasted != nil }
    let read = try #require(i.pasted)
    #expect(read.title == "Party" && read.count == 3 && read.sections == 2)
    #expect(read.rows.map(\.depth) == [0, 1, 0] && read.rows.map(\.done) == [false, true, false])
    #expect(read.rows[0].start?.days == 1 && read.rows[0].tags == ["sweet"])
    #expect(read.rows.map(\.section) == ["Food", nil, "Music"])
    await i.importPasted(target: nil, name: "Party", into: "Party")
    #expect(i.ended?.tasks == 3 && i.ended?.into == "Party" && i.ended?.error == nil)
    #expect(i.text == "" && i.pasted == nil)
    try await wait("the list") { lists(s).contains("Party") }

    // Typing again puts the end away; blank text has no preview.
    i.type("Milk")
    #expect(i.ended == nil)
    try await wait("the preview") { i.pasted?.count == 1 }
    let party = try #require(i.pasted?.lists.first { $0.name == "Party" })
    i.type(" \n")
    #expect(i.pasted == nil)
    i.type("Milk")
    try await wait("the preview") { i.pasted?.count == 1 }
    await i.importPasted(target: party.id, name: "", into: party.name)
    #expect(i.ended?.lists == 0 && i.ended?.tasks == 1)
  }

  /// Todoist, as the app asks it.
  private actor Fake {
    var asked: [URLRequest] = []
    let answers: [(Int, String)]
    init(_ answers: [(Int, String)]) { self.answers = answers }
    func ask(_ r: URLRequest) -> (status: Int, body: Data) {
      asked.append(r)
      let (status, body) = answers[min(asked.count, answers.count) - 1]
      return (status, Data(body.utf8))
    }
  }

  // @feature:import.todoist
  @Test func aTodoistAccountIsReadWithItsToken() async throws {
    let s = Session(keys: MemoryKeys(), folder: folder.appendingPathComponent("app"))
    let fake = Fake([
      (200, """
        {"projects":[{"id":"p1","name":"Inbox","inbox_project":true},{"id":"p2","name":"Groceries"}],
        "items":[{"id":"i1","project_id":"p2","content":"Milk"}]}
        """),
      (200, #"{"items":[{"id":"i2","project_id":"p2","content":"Bread","checked":true,"completed_at":"2026-12-01T10:00:00Z"}],"next_cursor":"a b"}"#),
      (200, #"{"items":[],"next_cursor":null}"#),
      (403, "{}"),
    ])
    s.todoist = { await fake.ask($0) }
    await s.start()
    await s.startLocal()
    #expect(await s.createList("Groceries") != nil)
    try await wait("the list here") { lists(s).contains("Groceries") }

    #expect(await s.importer.readTodoist(token: " secret\n"))
    let found = try #require(s.importer.todoist)
    #expect(found.tasks == 2 && found.clashes.map(\.name) == ["Groceries"])
    let asked = await fake.asked
    #expect(asked.count == 4)
    #expect(asked.allSatisfy { $0.url?.host() == "api.todoist.com" && $0.url?.scheme == "https" })
    #expect(asked.allSatisfy { $0.value(forHTTPHeaderField: "Authorization") == "Bearer secret" })
    #expect(asked[0].httpMethod == "POST")
    #expect(asked[0].httpBody == Data("sync_token=*&resource_types=%5B%22all%22%5D".utf8))
    #expect(asked[2].url?.absoluteString.hasSuffix("&limit=200&cursor=a%20b") == true)
    let from = try #require(asked[1].url?.query()?.firstMatch(of: /since=([^&]+)&until=([^&]+)&/))
    #expect(asked[3].url?.query()?.contains("until=\(from.1)&") == true)

    s.importer.mergeTodoist(found.clashes[0].key, true)
    await s.importer.importTodoist()
    #expect(s.importer.ended == .init(source: .todoist, lists: 0, tasks: 2, error: nil, into: nil))
    #expect(s.importer.todoist == nil)
  }

  // @feature:import.todoist
  @Test func whatTodoistRefusesIsSaid() async throws {
    let s = Session(keys: MemoryKeys(), folder: folder.appendingPathComponent("app"))
    let answers: [(Int, Importer.TodoistProblem)] = [
      (401, .refused), (403, .refused), (500, .status(500)), (302, .status(302)), (200, .unreachable),
    ]
    let fake = Fake(answers.map { ($0.0, "no") })
    s.todoist = { await fake.ask($0) }
    await s.start()
    await s.startLocal()
    for (status, problem) in answers {
      #expect(await !s.importer.readTodoist(token: "secret"), "\(status)")
      #expect(s.importer.todoistProblem == problem, "\(status)")
    }
    // What can't be a token is never sent.
    #expect(await !s.importer.readTodoist(token: "two\nlines"))
    #expect(s.importer.todoistProblem == .refused)
    #expect(await fake.asked.count == answers.count)
  }

  /// A zip of stored entries.
  private static func zip(_ files: [(String, String)]) -> Data {
    func n(_ v: Int, _ count: Int) -> Data { Data((0..<count).map { UInt8(v >> (8 * $0) & 0xff) }) }
    var (out, directory) = (Data(), Data())
    for (name, text) in files {
      let (name, body) = (Data(name.utf8), Data(text.utf8))
      let sizes = n(0, 4) + n(body.count, 4) + n(body.count, 4) + n(name.count, 2) + n(0, 2)
      directory += n(0x0201_4b50, 4) + n(20, 2) + n(20, 2) + n(0, 8) + sizes
      directory += n(0, 10) + n(out.count, 4) + name
      out += n(0x0403_4b50, 4) + n(20, 2) + n(0, 8) + sizes + name + body
    }
    let end = n(0x0605_4b50, 4) + n(0, 4) + n(files.count, 2) + n(files.count, 2)
    return out + directory + end + n(directory.count, 4) + n(out.count, 4) + n(7, 2) + Data("comment".utf8)
  }
}
