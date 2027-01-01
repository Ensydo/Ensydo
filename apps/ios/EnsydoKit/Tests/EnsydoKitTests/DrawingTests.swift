import Foundation
import Testing

@testable import EnsydoKit

/// The drawing editor without its page: this says what the page would (bridge.ts).
// @feature:attachments.drawing
@MainActor struct DrawingTests {
  private let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  private let s: FilesTests.Stand

  init() { s = FilesTests.Stand(folder) }

  private static func scene(_ words: String, erased: Bool = false) -> String {
    #"{"type":"excalidraw","elements":[{"type":"text","text":"\#(words)","isDeleted":\#(erased)}],"files":{}}"#
  }

  private static let there = try! JSONDecoder().decode(
    EnsydoKit.Attachment.self,
    from: Data(
      #"{"id":"a1","name":"Plan.excalidraw","type":"\#(Drawing.type)","kind":"drawing","group":"media","label":""}"#
        .utf8))

  /// The page: what it was told, and what it answers.
  @MainActor private final class Page {
    var told: [JSON] = []
    /// What it says when it's asked; nil: nothing at all.
    var answer: JSON? = .null
    let of: Drawing
    let number: Int
    /// iOS lets it draw.
    private let frames: Bool

    init(_ of: Drawing, frames: Bool = true) {
      (self.of, number, self.frames) = (of, of.page, frames)
      of.connect(
        of.page, look: { [self] in if self.frames { say(["t": "seen"]) } }
      ) { [self] in
        let message = try! JSON(text: $0)
        told.append(message)
        if message["t"] == "ask", let answer {
          say(["t": "scene", "id": message["id"] ?? .null, "json": answer])
        }
      }
      say(["t": "ready"])
    }

    func say(_ message: JSON) { of.heard(message.text, from: number) }
    func draw(_ scene: String) {
      say(["t": "changed"])
      say(["t": "draft", "json": .string(scene)])
      answer = .string(scene)
    }
  }

  private func until(_ what: @MainActor () -> Bool) async throws {
    for _ in 0..<500 where !what() { try await Task.sleep(for: .milliseconds(10)) }
    try #require(what())
  }

  /// In the editor, as the page shows it.
  private func shown(_ drawing: Drawing, frames: Bool = true) async throws -> Page {
    drawing.start(dark: false, german: true)
    let page = Page(drawing, frames: frames)
    try await until { !page.told.isEmpty }
    page.say(["t": "opened"])
    try await until { drawing.stage == .open && drawing.seen == frames }
    return page
  }

  /// One of the task's, downloaded.
  private func open(_ content: String = scene("old"), only looked: Bool = false) async throws -> Drawing {
    let files = s.files!
    let place: @MainActor (Picked, EnsydoKit.Attachment?) -> Void = { made, old in
      _ = files.replace(old!.id, on: "t1", with: made)
    }
    let drawing = Drawing(Self.there, of: "t1", files, place: looked ? nil : place)
    drawing.start(dark: true, german: false)
    await s.asked("open")
    let transfer = s.last
    try Files.plain(files.folder)
    try Data(content.utf8).write(to: files.folder.appendingPathComponent(transfer + ".plain"))
    s.end("open", ["outcome": "opened", "file": .string(transfer + ".plain")])
    return drawing
  }

  private func keptText() throws -> String? {
    try left().first { $0.hasSuffix(".taken") }.map {
      try String(contentsOf: folder.appendingPathComponent("taken/" + $0), encoding: .utf8)
    }
  }
  private func left() -> [String] {
    (try? FileManager.default.contentsOfDirectory(atPath: folder.appendingPathComponent("taken").path)) ?? []
  }

  @Test func aNewOneIsAttachedOnceItsClosed() async throws {
    var placed: [Picked] = []
    let drawing = Drawing(new: "Drawing", for: .init(task: "t1", comment: false), s.files) { file, old in
      placed.append(file)
      #expect(old == nil)
    }
    let page = try await shown(drawing)
    #expect(page.told == [["t": "open", "json": nil, "theme": "light", "lang": "de", "readOnly": false]])
    drawing.look(dark: true)
    #expect(page.told.last == ["t": "theme", "theme": "dark"])

    page.draw(Self.scene("one"))
    try await until { try! keptText() != nil }
    #expect(drawing.changed)
    // Drawn on since.
    page.answer = .string(Self.scene("two"))
    #expect(await drawing.close())
    let file = try #require(placed.first)
    #expect((file.name, file.type) == ("Drawing.excalidraw", Drawing.type))
    #expect(file.size == Int64(Self.scene("two").utf8.count))
    #expect(try keptText() == Self.scene("two"))
  }

  @Test func anEmptyNewOneIsNoFile() async throws {
    for drawn in [nil, Self.scene("gone", erased: true)] {
      let drawing = Drawing(new: "Drawing", for: .init(task: "t1", comment: false), s.files) { _, _ in
        Issue.record("attached")
      }
      let page = try await shown(drawing)
      if let drawn { page.draw(drawn) }
      #expect(await drawing.close())
      try await until { left().isEmpty }
    }
  }

  @Test func aChangedOneTakesItsOwnPlace() async throws {
    let drawing = try await open()
    #expect(drawing.name == "Plan")
    let page = try await shown(drawing)
    #expect(page.told.first?["json"]?.string == Self.scene("old"))
    let plain = try #require(drawing.opened?.url)
    page.draw(Self.scene("new"))
    #expect(await drawing.close())
    #expect(!FileManager.default.fileExists(atPath: plain.path))
    #expect((s.sent.last?["event"], s.sent.last?["id"]) == ("replace", "a1"))
    #expect(s.sent.last?["name"] == "Plan.excalidraw")
    #expect(try keptText() == Self.scene("new"))
  }

  @Test func oneThatWasOnlyLookedAtStaysAsItIs() async throws {
    let drawing = try await open()
    _ = try await shown(drawing)
    #expect(await drawing.close())
    #expect(s.sent.last?["event"] == "open")
    #expect(left().isEmpty)
  }

  /// A page with somebody else's drawing may say what it likes.
  @Test func nothingIsWrittenOfOneThatsOnlyToBeSeen() async throws {
    let drawing = try await open(only: true)
    let page = try await shown(drawing)
    #expect(page.told.first?["readOnly"] == true)
    page.draw(Self.scene("mine"))
    #expect(await drawing.close())
    #expect(!drawing.changed)
    #expect(left().isEmpty)
    #expect(s.sent.last?["event"] == "open")
  }

  @Test func whatIsNoDrawingIsNeitherShownNorKept() async throws {
    let broken = try await open(#"{"type":"other","elements":[]}"#)
    try await until { broken.stage == .failed }

    let drawing = Drawing(new: "Drawing", for: .init(task: "t1", comment: false), s.files) { _, _ in
      Issue.record("attached")
    }
    let page = try await shown(drawing)
    for text in ["", "[]", "{", #"{"t":"draft","json":"{}"}"#, #"{"t":"draft","json":7}"#, #"{"t":"eval"}"#] {
      drawing.heard(text, from: 0)
    }
    // Its answer isn't one either: it's told apart from "nothing changed", and stays open.
    page.answer = "{}"
    #expect(await !drawing.close())
    #expect(drawing.stage == .open)
    #expect(left().isEmpty)
    drawing.discard()
  }

  @Test func aPageThatDoesntAnswerIsntClosedOnItsOwn() async throws {
    let drawing = Drawing(new: "Drawing", for: .init(task: "t1", comment: false), s.files) { _, _ in
      Issue.record("attached")
    }
    drawing.patience.answer = .milliseconds(50)
    let page = try await shown(drawing)
    page.draw(Self.scene("one"))
    try await until { try! keptText() != nil }
    page.answer = nil
    #expect(await !drawing.close())
    // Left without it: nothing stays.
    drawing.discard()
    try await until { left().isEmpty }
  }

  @Test func aPageThatNeverComesIsGivenUp() async throws {
    let drawing = Drawing(new: "Drawing", for: .init(task: "t1", comment: false), s.files) { _, _ in }
    drawing.patience.load = .milliseconds(50)
    drawing.start(dark: false, german: false)
    try await until { drawing.stage == .failed }
    #expect(await drawing.close())
  }

  @Test func aPageThatDoesntOpenWhatItWasGivenIsGivenUp() async throws {
    let drawing = Drawing(new: "Drawing", for: .init(task: "t1", comment: false), s.files) { _, _ in }
    drawing.start(dark: false, german: false)
    // It came in time, and has as long again for the drawing.
    drawing.patience.load = .milliseconds(50)
    let page = Page(drawing)
    try await until { !page.told.isEmpty }
    try await until { drawing.stage == .failed }
    #expect(await drawing.close())
  }

  /// Closed while it loads, or after it couldn't be shown: the file stays as it is, and nothing is left
  /// that the next start takes for a change.
  @Test(arguments: [false, true], [false, true])
  func oneThatNeverOpenedStaysAsItIs(given: Bool, failed: Bool) async throws {
    let drawing = try await open()
    try await until { drawing.opened != nil }
    let plain = try #require(drawing.opened?.url)
    if failed { drawing.patience.load = .milliseconds(50) }
    if given {
      let page = Page(drawing)
      try await until { !page.told.isEmpty }
    } else if failed {
      // Its first wait began with the usual patience.
      drawing.fail(0)
    }
    if failed { try await until { drawing.stage == .failed } }
    #expect(!drawing.changed)
    #expect(await drawing.close())
    drawing.left()
    try await Task.sleep(for: .milliseconds(100))
    #expect(s.sent.last?["event"] == "open")
    #expect(left().isEmpty)
    #expect(s.files.uploads.isEmpty)
    #expect(!FileManager.default.fileExists(atPath: plain.path))
    let again = FilesTests.Stand(folder)
    await again.files.offerLeft()
    #expect(again.files.uploads.isEmpty)
  }

  /// What was drawn before and didn't get to its place isn't put there unseen: it stays offered.
  @Test(arguments: [false, true])
  func aChangeThatNeverOpenedIsStillOffered(failed: Bool) async throws {
    let files = s.files!
    let made = try #require(
      await files.keep(
        drawing: Data(Self.scene("new").utf8), in: nil, name: "Plan.excalidraw",
        for: .init(task: "t1", comment: false), replaces: "a1"))
    files.offer(made, for: .init(task: "t1", comment: false), replaces: "a1")
    let drawing = Drawing(Self.there, of: "t1", files) { files.replace($1!.id, on: "t1", with: $0) }
    drawing.start(dark: false, german: false)
    try await until { files.uploads.isEmpty }
    if failed {
      drawing.fail(0)
      try await until { drawing.stage == .failed }
    }
    #expect(!drawing.changed)
    #expect(await drawing.close())
    #expect(files.uploads.map(\.problem) == ["interrupted"])
    #expect(files.uploads[0].file.id == made.id)
    #expect(s.sent.last?["event"] != "replace")
    #expect(try keptText() == Self.scene("new"))
  }

  @Test func aPageIosEndedGetsASuccessorWithWhatWasDrawn() async throws {
    var placed: [Picked] = []
    let drawing = Drawing(new: "Drawing", for: .init(task: "t1", comment: false), s.files) { file, _ in
      placed.append(file)
    }
    let first = try await shown(drawing)
    first.draw(Self.scene("one"))
    drawing.lost(0)
    try await until { drawing.page == 1 }
    #expect(drawing.stage == .loading)
    // The old one has nothing to say any more.
    first.draw(Self.scene("late"))
    let second = Page(drawing)
    try await until { !second.told.isEmpty }
    #expect(second.told.first?["json"]?.string == Self.scene("one"))
    second.say(["t": "opened"])
    try await until { drawing.stage == .open }
    // It says that nothing changed: since it opened.
    #expect(await drawing.close())
    #expect(placed.count == 1)
    #expect(try keptText() == Self.scene("one"))
  }

  /// iOS can leave a page without a frame for half a minute: it's open, but nobody sees it yet.
  @Test func anOpenOneIsSeenOnlyWithItsFirstFrame() async throws {
    let drawing = Drawing(new: "Drawing", for: .init(task: "t1", comment: false), s.files) { _, _ in }
    let page = try await shown(drawing, frames: false)
    page.say(["t": "seen"])
    try await until { drawing.seen }

    // The next page is covered again, and a late frame of the old one says nothing about it.
    let other = Drawing(new: "Drawing", for: .init(task: "t1", comment: false), s.files) { _, _ in }
    let old = try await shown(other, frames: false)
    other.lost(0)
    try await until { other.page == 1 }
    let next = Page(other, frames: false)
    try await until { !next.told.isEmpty }
    next.say(["t": "seen"])
    next.say(["t": "opened"])
    try await until { other.stage == .open }
    old.say(["t": "seen"])
    try await Task.sleep(for: .milliseconds(100))
    #expect(!other.seen)
    next.say(["t": "seen"])
    try await until { other.seen }
  }

  /// Closed while only the app's cover was there: what was drawn before isn't saved unseen.
  @Test func anEarlierChangeThatWasOpenButNotSeenIsOfferedAgain() async throws {
    let drawing = try await open()
    try await shown(drawing).draw(Self.scene("new"))
    try await until { try! keptText() != nil }

    let again = FilesTests.Stand(folder)
    await again.files.offerLeft()
    let on = Drawing(Self.there, of: "t1", again.files) { _, _ in Issue.record("attached") }
    _ = try await shown(on, frames: false)
    #expect(!on.changed)
    #expect(await on.close())
    #expect(again.files.uploads.map(\.problem) == ["interrupted"])
    #expect(try keptText() == Self.scene("new"))
  }

  @Test func aPageThatAlwaysEndsIsGivenUpAndNothingIsLost() async throws {
    var placed: [Picked] = []
    let drawing = Drawing(new: "Drawing", for: .init(task: "t1", comment: false), s.files) { file, _ in
      placed.append(file)
    }
    let page = try await shown(drawing)
    page.draw(Self.scene("one"))
    for n in 0..<3 {
      drawing.lost(n)
      try await until { drawing.page == n + 1 || drawing.stage == .failed }
    }
    #expect(drawing.stage == .failed)
    #expect(await drawing.close())
    #expect(placed.count == 1)
  }

  @Test func whatWasDrawnIsThereAfterTheAppWasEnded() async throws {
    let drawing = try await open()
    let page = try await shown(drawing)
    page.draw(Self.scene("new"))
    try await until { try! keptText() != nil }

    let again = FilesTests.Stand(folder)
    await again.files.offerLeft()
    let upload = try #require(again.files.uploads.first)
    #expect((upload.item, upload.replaces, upload.problem) == ("t1", "a1", "interrupted"))
    #expect(upload.file.size == Int64(Self.scene("new").utf8.count))

    // Opened instead of tried again: it's gone on with.
    let on = Drawing(Self.there, of: "t1", again.files) { again.files.replace($1!.id, on: "t1", with: $0) }
    let next = try await shown(on)
    #expect(next.told.first?["json"]?.string == Self.scene("new"))
    #expect(on.changed)
    #expect(again.files.uploads.isEmpty)
    // Closed without more: it was saved before, so it stays offered.
    on.discard()
    try await until { again.files.uploads.count == 1 }
    #expect(again.files.uploads[0].file.id == upload.file.id)
  }

  @Test func aViewThatGoesOffersWhatWasDrawn() async throws {
    let drawing = try await open()
    let page = try await shown(drawing)
    page.draw(Self.scene("new"))
    drawing.left()
    try await until { s.files.uploads.count == 1 }
    #expect(s.files.uploads[0].problem == "interrupted")
    #expect(try keptText() == Self.scene("new"))
    #expect(await drawing.close())
    #expect(s.files.uploads.count == 1)
  }

  @Test func signedOutNothingMoreIsKept() async throws {
    let drawing = try await open()
    let page = try await shown(drawing)
    s.files.forget()
    page.draw(Self.scene("new"))
    drawing.left()
    try await Task.sleep(for: .milliseconds(100))
    #expect(left().isEmpty)
    #expect(s.files.uploads.isEmpty)
  }

  /// Opened again while it's still on its way: not as it was before.
  @Test func theOneOnItsWayIsWaitedFor() async throws {
    let files = s.files!
    let made = try #require(
      await files.keep(
        drawing: Data(Self.scene("new").utf8), in: nil, name: "Plan.excalidraw",
        for: .init(task: "t1", comment: false), replaces: "a1"))
    files.replace("a1", on: "t1", with: made)
    let drawing = Drawing(Self.there, of: "t1", files) { files.replace($1!.id, on: "t1", with: $0) }
    drawing.start(dark: false, german: false)
    try await Task.sleep(for: .milliseconds(150))
    #expect(s.sent.last?["event"] == "replace")
    s.end("replace", ["outcome": "replaced", "id": "a2"])
    await s.asked("open")
    #expect(s.sent.last?["id"] == "a2")
    s.end("open", ["outcome": "failed", "code": "unreachable"])
    try await until { drawing.stage == .failed }
  }

  /// Its readable copy comes when nobody is there any more to delete it.
  @Test func closedWhileItsDownloadedItsCopyDoesntStay() async throws {
    let drawing = Drawing(Self.there, of: "t1", s.files) { _, _ in Issue.record("attached") }
    drawing.start(dark: false, german: false)
    await s.asked("open")
    let transfer = s.last
    #expect(await drawing.close())
    try Files.plain(s.files.folder)
    try Data(Self.scene("old").utf8).write(
      to: s.files.folder.appendingPathComponent(transfer + ".plain"))
    s.end("open", ["outcome": "opened", "file": .string(transfer + ".plain")])
    let left = { [s] in
      (FileManager.default.enumerator(atPath: s.files.folder.path)?.allObjects as? [String] ?? [])
        .filter { !$0.hasPrefix(".") && ($0.hasSuffix(".plain") || $0.hasSuffix(".excalidraw")) }
    }
    try await until { left().isEmpty }
    try await Task.sleep(for: .milliseconds(100))
    #expect(left().isEmpty)
    #expect(drawing.opened == nil)
  }

  @Test func closedWhileItWaitsForAnUploadThatOneCanStillBeTriedAgain() async throws {
    let files = s.files!
    let made = try #require(
      await files.keep(
        drawing: Data(Self.scene("new").utf8), in: nil, name: "Plan.excalidraw",
        for: .init(task: "t1", comment: false), replaces: "a1"))
    files.replace("a1", on: "t1", with: made)
    let drawing = Drawing(Self.there, of: "t1", files) { _, _ in Issue.record("attached") }
    drawing.start(dark: false, german: false)
    try await Task.sleep(for: .milliseconds(150))
    #expect(await drawing.close())
    s.end("replace", ["outcome": "failed", "code": "unreachable"])
    try await Task.sleep(for: .milliseconds(300))
    #expect(files.uploads.map(\.file.id) == [made.id])
    #expect(files.uploads.first?.problem == "unreachable")
    #expect(!s.sent.contains { $0["event"] == "open" })
  }

  /// A new task's was drawn on when the app ended: it isn't there twice.
  @Test func aNewTasksIsOfferedOnce() async throws {
    let first = try #require(
      await s.files.take(Data(Self.scene("one").utf8), name: "Drawing.excalidraw", type: Drawing.type, for: .newTask))
    try await Task.sleep(for: .milliseconds(20))
    let second = try #require(
      await s.files.keep(
        drawing: Data(Self.scene("two").utf8), in: nil, name: "Drawing.excalidraw", for: .newTask,
        replaces: first.id))
    let again = FilesTests.Stand(folder)
    #expect(await again.files.offerLeft() == [second])
    try await until { left().count == 2 }
  }

  @Test func namesThatAreFree() {
    #expect(Drawing.free("Drawing", beside: ["a.png"]) == "Drawing")
    #expect(Drawing.free("Drawing", beside: ["drawing.excalidraw", "Drawing 2.excalidraw"]) == "Drawing 3")
    #expect(Undoable(lost: .drawing("a", edited: "b", item: "t")).kind == "drawingSaved")
  }
}
