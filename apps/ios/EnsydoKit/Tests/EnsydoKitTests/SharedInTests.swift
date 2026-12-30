import Foundation
import Testing

@testable import EnsydoKit
@testable import EnsydoShares

/// Shared from another app: what the extension writes, and what the app makes of it.
@MainActor
struct SharedInTests {
  private let group = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  private let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
  private let keys = MemoryKeys()
  private var box: SharedInbox { SharedInbox(container: group) }
  private var files: FileManager { .default }

  private static let png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3])

  private func session() async -> Session {
    let s = Session(keys: keys, folder: folder, group: group)
    await s.start()
    s.visible(true)
    return s
  }

  private func started() async throws -> Session {
    let s = await session()
    await s.startLocal()
    try #require(s.phase == .open)
    return s
  }

  /// Shares come in by their time, in milliseconds: two written within one would have no order.
  private static var last = Date.distantPast
  private static func next() -> Date {
    last = max(.now, last.addingTimeInterval(0.002))
    return last
  }

  /// As the extension does it.
  @discardableResult private func share(
    _ title: String = "", text: String = "", url: String = "", pictures: [String] = []
  ) throws -> String {
    let draft = try box.begin()
    for index in pictures.indices { try draft.add(Self.png, as: index) }
    try draft.keep(title: title, text: text, url: url, pictures: pictures, at: Self.next())
    return draft.id
  }

  private func until(_ what: () -> Bool) async {
    for _ in 0..<1000 where !what() { try? await Task.sleep(for: .milliseconds(10)) }
  }

  private func screen<M: Decodable & Sendable>(
    _ s: Session, _ key: ScreenKey, as _: M.Type, until: (M) -> Bool
  ) async throws -> M {
    let model = ScreenModel<M>(key, s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    for _ in 0..<1000 {
      if let m = model.shown.model, until(m) { return m }
      try await Task.sleep(for: .milliseconds(10))
    }
    Issue.record("\(key) never got there")
    return try #require(model.shown.model)
  }

  private func inbox(_ s: Session, count: Int) async throws -> [String] {
    let browse = try await screen(s, .browse, as: Browse.self) { $0.inbox != nil }
    let list = try await screen(s, .list(try #require(browse.inbox).id), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).count >= count
    }
    return list.parts.flatMap(\.rows).map(\.task.title).sorted()
  }

  // MARK: The app takes it in

  // @feature:capture.share-target
  @Test func aLinkAPictureAndTextBecomeInboxTasks() async throws {
    let s = try await started()
    _ = try await inbox(s, count: 0)
    try share("How to prune roses", url: "https://garden.example/roses")
    try share(text: "Ring the plumber")
    let photo = try share(pictures: ["Leak.png"])
    await s.takeShared()
    let titles = try await inbox(s, count: 3)
    #expect(titles.count == 3 && titles.contains("Ring the plumber"))
    #expect(titles.contains { $0.contains("How to prune roses") }, "\(titles)")
    let card = try await screen(s, .task(photo), as: TaskCard.self) { !$0.attachments.isEmpty }
    #expect(card.attachments.map(\.name) == ["Leak.png"])
    // It opens at once, as its tile does it.
    let opened = try #require(await s.files.open(card.attachments[0], of: photo, quietly: true))
    #expect(try Data(contentsOf: opened.url) == Self.png)
    s.files.close(opened)
    // The last one's card opens, and nothing waits any more.
    #expect(s.sharedIn == photo)
    #expect(s.problem == nil)
    let store = try #require(s.kept?.store)
    #expect(box.waiting(for: store).isEmpty)
    #expect(try files.contentsOfDirectory(atPath: box.root.appendingPathComponent(store).path).isEmpty)
  }

  /// Beside a picture its link and text stay, in the notes; one shared meanwhile comes right after.
  @Test func aLinkBesideAPictureStays() async throws {
    let s = try await started()
    _ = try await inbox(s, count: 0)
    let id = try share("Roses", text: "Look", url: "https://garden.example/roses", pictures: ["Rose.png"])
    let taking = Task { await s.takeShared() }
    while !s.takingShared { await Task.yield() }
    try share(text: "Ring the plumber")
    await s.takeShared()
    await taking.value
    #expect(try await inbox(s, count: 2).count == 2)
    let card = try await screen(s, .task(id), as: TaskCard.self) { !$0.attachments.isEmpty }
    #expect("\(card)".contains("https://garden.example/roses") && "\(card)".contains("Look"))
  }

  /// A picture that can't be moved stays where it was, whole.
  @Test func aPictureThatCantBeTakenStays() async throws {
    let s = try await started()
    _ = try await inbox(s, count: 0)
    let id = try share(pictures: ["Leak.png"])
    let store = try #require(s.kept?.store)
    // Something lies where it would go.
    let blocked = s.files.takenPlace("\(id)-0")
    try files.createDirectory(at: blocked, withIntermediateDirectories: true)
    await s.takeShared()
    #expect(s.problem == "shared_file")
    let waiting = try #require(box.waiting(for: store).first)
    #expect(try waiting.pictures().first?.there != nil)
    try files.removeItem(at: blocked)
    await s.takeShared()
    #expect(box.waiting(for: store).isEmpty)
    let card = try await screen(s, .task(id), as: TaskCard.self) { !$0.attachments.isEmpty }
    #expect(card.attachments.count == 1)
    #expect(try await inbox(s, count: 1).count == 1)
  }

  @Test func whatWaitedIsThereWhenTheAppOpens() async throws {
    let first = try await started()
    _ = try await inbox(first, count: 0)
    try share(text: "Ring the plumber")
    let again = await session()
    await until { again.sharedIn != nil }
    #expect(try await inbox(again, count: 1) == ["Ring the plumber"])
  }

  /// The app was killed between the core keeping the task and the share being let go.
  @Test func aCrashInBetweenDoesNotAddItTwice() async throws {
    let first = try await started()
    _ = try await inbox(first, count: 0)
    let id = try share(text: "Ring the plumber", pictures: ["Leak.png"])
    let store = try #require(first.kept?.store)
    let there = box.root.appendingPathComponent(store).appendingPathComponent(id)
    let copy = group.appendingPathComponent("copy")
    try files.copyItem(at: there, to: copy)
    await first.takeShared()
    _ = try await screen(first, .task(id), as: TaskCard.self) { !$0.attachments.isEmpty }
    // As it lay there then: its picture already moved.
    try files.removeItem(at: copy.appendingPathComponent("0"))
    try files.moveItem(at: copy, to: there)

    let again = await session()
    await until { box.waiting(for: store).isEmpty }
    #expect(box.waiting(for: store).isEmpty)
    #expect(try await inbox(again, count: 1).count == 1)
    let card = try await screen(again, .task(id), as: TaskCard.self) { !$0.attachments.isEmpty }
    #expect(card.attachments.count == 1)
    #expect(again.problem == nil)
  }

  /// The phone locks while the first is taken in: the pictures of the next can't be read, which
  /// doesn't make them no pictures.
  @Test func whatCantBeReadNowStays() async throws {
    let s = try await started()
    _ = try await inbox(s, count: 0)
    let store = try #require(s.kept?.store)
    let only = try share(pictures: ["Leak.png"])
    let both = try share(text: "Ring the plumber", pictures: ["Tap.png"])
    let plain = try share(text: "Buy a washer")
    for locked in [only + "/0", only + "/item.json"] {
      var cut = box
      cut.open = {
        if $0.path.hasSuffix(locked) || $0.path.hasSuffix(both + "/0") { throw CocoaError(.fileReadNoPermission) }
        return try FileHandle(forReadingFrom: $0)
      }
      s.shares = cut
      await s.takeShared()
      #expect(s.problem == nil)
      #expect(Set(box.waiting(for: store).map(\.id)) == [only, both])
      #expect(cut.left(for: store) == 2)
      #expect(try await inbox(s, count: 1) == ["Buy a washer"])
    }
    #expect(plain != only)

    s.shares = box
    await s.takeShared()
    #expect(box.left(for: store) == 0)
    #expect(try await inbox(s, count: 3).count == 3)
    for id in [only, both] {
      let card = try await screen(s, .task(id), as: TaskCard.self) { !$0.attachments.isEmpty }
      #expect(card.attachments.count == 1)
    }
  }

  @Test func overAFormWithTextInItNoCardOpens() async throws {
    let s = try await started()
    _ = try await inbox(s, count: 0)
    s.unsavedForms = [UUID()]
    try share(text: "Ring the plumber")
    await s.takeShared()
    #expect(try await inbox(s, count: 1).count == 1)
    #expect(s.sharedIn == nil)
  }

  @Test func offScreenItWaits() async throws {
    let s = try await started()
    _ = try await inbox(s, count: 0)
    s.visible(false)
    try share(text: "Ring the plumber")
    await s.takeShared()
    let store = try #require(s.kept?.store)
    #expect(box.waiting(for: store).count == 1)
    s.visible(true)
    await until { box.waiting(for: store).isEmpty }
    #expect(box.waiting(for: store).isEmpty)
  }

  // MARK: Whose it is

  @Test func withoutAStoreThereIsNowhereToPutIt() async throws {
    #expect(throws: SharedInbox.Refusal.nowhere) { try box.begin() }
    let s = await session()
    #expect(s.phase == .welcome)
    #expect(throws: SharedInbox.Refusal.nowhere) { try box.begin() }
  }

  /// One that's still being written when its store goes ends with an error, and leaves nothing.
  @Test func aStoreThatGoesTakesItsSharesAlong() async throws {
    let s = try await started()
    let store = try #require(s.kept?.store)
    try share(text: "Ring the plumber")
    let late = try box.begin()
    #expect(await s.deleteLocal() == nil)
    #expect(s.phase == .welcome)
    #expect(throws: SharedInbox.Refusal.failed) {
      try late.keep(title: "", text: "Too late", url: "", pictures: [], at: .now)
    }
    #expect(throws: SharedInbox.Refusal.nowhere) { try box.begin() }
    #expect(!files.fileExists(atPath: box.root.appendingPathComponent(store).path))

    // Who starts next sees nothing of it.
    await s.startLocal()
    try #require(s.phase == .open)
    #expect(s.kept?.store != store)
    await s.takeShared()
    #expect(try await inbox(s, count: 0).isEmpty)
    #expect(s.sharedIn == nil)
  }

  /// Start syncing puts the store aside, and deletes it once its tasks are in the account: what was
  /// shared to it is taken in first, or it doesn't start.
  @Test func startSyncingLeavesNoShareBehind() async throws {
    let s = try await started()
    _ = try await inbox(s, count: 0)
    let store = try #require(s.kept?.store)
    try share(pictures: ["Leak.png"])
    var locked = box
    locked.open = {
      if $0.lastPathComponent == "0" { throw CocoaError(.fileReadNoPermission) }
      return try FileHandle(forReadingFrom: $0)
    }
    s.shares = locked
    #expect(await s.startSyncing() == "files")
    #expect(s.phase == .open)
    #expect(box.left(for: store) == 1)
    // It stayed, so shares go to it still.
    try share(text: "Ring the plumber")

    s.shares = box
    // The picture is attached in a moment.
    var end = await s.startSyncing()
    for _ in 0..<500 where end == "files" {
      try await Task.sleep(for: .milliseconds(10))
      end = await s.startSyncing()
    }
    #expect(end == nil)
    #expect(box.left(for: store) == 0)
    #expect(throws: SharedInbox.Refusal.nowhere) { try box.begin() }
    await s.resumeLocal()
    s.visible(true)
    #expect(try await inbox(s, count: 2).count == 2)
  }

  /// Its folder is there still, but nobody would take it in.
  @Test func oneFinishedAfterItsStoreClosedSaysSo() throws {
    let store = UUID().uuidString.lowercased()
    try box.open(store)
    let late = try box.begin()
    box.close()
    #expect(throws: SharedInbox.Refusal.failed) {
      try late.keep(title: "", text: "Too late", url: "", pictures: [], at: .now)
    }
    #expect(box.left(for: store) == 0)
  }

  @Test func whatIsNobodysIsDeleted() throws {
    let (one, two) = (UUID().uuidString.lowercased(), UUID().uuidString.lowercased())
    try box.open(two)
    try share(text: "Two's")
    try box.open(one)
    try share(text: "One's")
    let cut = try box.begin()
    #expect(box.waiting(for: one).map(\.text) == ["One's"])
    box.sweep(keeping: [one], now: .now)
    #expect(box.waiting(for: two).isEmpty)
    #expect(!files.fileExists(atPath: box.root.appendingPathComponent(two).path))
    // One being written right now stays; cut off an hour ago, it goes.
    #expect(files.fileExists(atPath: cut.part.path))
    box.sweep(keeping: [one], now: .now + 7200)
    #expect(!files.fileExists(atPath: cut.part.path))
    #expect(box.waiting(for: one).count == 1)
  }

  // MARK: What's taken

  @Test func aFullFolderRefusesTheNewOne() throws {
    let store = UUID().uuidString.lowercased()
    try box.open(store)
    for i in 0..<SharedInbox.mostItems { try share(text: "\(i)") }
    #expect(throws: SharedInbox.Refusal.full) { try box.begin() }
    #expect(box.waiting(for: store).count == SharedInbox.mostItems)
  }

  @Test func onlyPicturesTextAndWebLinksAreTaken() throws {
    let store = UUID().uuidString.lowercased()
    try box.open(store)
    let draft = try box.begin()
    #expect(throws: SharedInbox.Refusal.nothing) { try draft.add(Data("<svg/>".utf8), as: 0) }
    #expect(throws: SharedInbox.Refusal.tooLarge) { try draft.add(Self.png, as: SharedInbox.mostPictures) }
    #expect(throws: SharedInbox.Refusal.nothing) {
      try draft.keep(title: " ", text: "\n", url: "file:///etc/passwd", pictures: [], at: .now)
    }
    #expect(throws: SharedInbox.Refusal.tooLarge) {
      try draft.keep(
        title: "", text: String(repeating: "a", count: SharedInbox.mostText + 1), url: "", pictures: [],
        at: .now)
    }
    // Named, but refused above.
    #expect(throws: SharedInbox.Refusal.failed) {
      try draft.keep(title: "", text: "a", url: "", pictures: ["0"], at: .now)
    }
    #expect(throws: SharedInbox.Refusal.failed) {
      try draft.keep(title: "", text: "a", url: "", pictures: ["0", "1"], at: .now)
    }
    #expect(box.waiting(for: store).isEmpty)
    #expect(SharedItem.link("https://a.example/x?y#z") == "https://a.example/x?y#z")
    for no in ["file:///a", "javascript:alert(1)", "tel:112", "https://", "a.example", "https://a b"] {
      #expect(SharedItem.link(no) == nil, "\(no)")
    }
  }

  /// The app looks again: a folder shared with another program isn't trusted.
  @Test func theAppChecksWhatLiesThere() throws {
    let store = UUID().uuidString.lowercased()
    try box.open(store)
    let id = try share(text: "Look", pictures: ["../../a.png", "b.png"])
    let there = box.root.appendingPathComponent(store).appendingPathComponent(id)
    try Data("no picture".utf8).write(to: there.appendingPathComponent("1"))
    let item = try #require(box.waiting(for: store).first)
    #expect(try item.pictures().map(\.index) == [0])
    // A link out of the folder isn't followed.
    try files.removeItem(at: there.appendingPathComponent("0"))
    let secret = group.appendingPathComponent("secret")
    try Self.png.write(to: secret)
    try files.createSymbolicLink(at: there.appendingPathComponent("0"), withDestinationURL: secret)
    #expect(try item.pictures().isEmpty)

    try Data(#"{"title":"","text":"","url":"file:///a","pictures":[],"at":0}"#.utf8)
      .write(to: there.appendingPathComponent("item.json"))
    #expect(try #require(box.waiting(for: store).first).url.isEmpty)
    // Broken: it never can be read, so it goes.
    try Data("{".utf8).write(to: there.appendingPathComponent("item.json"))
    #expect(box.waiting(for: store).isEmpty)
    #expect(!files.fileExists(atPath: there.path))
    #expect(box.waiting(for: "../\(store)").isEmpty)
  }

  @Test func aUITestsTimeForSavedGoesWithTheNextStart() throws {
    try files.createDirectory(at: group, withIntermediateDirectories: true)
    #expect(SharedInbox.savedStays(in: group) == nil)
    SharedInbox.setSavedStays(5, in: group)
    #expect(SharedInbox.savedStays(in: group) == 5)
    SharedInbox.setSavedStays(nil, in: group)
    #expect(SharedInbox.savedStays(in: group) == nil)
  }
}
