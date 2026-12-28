import Foundation
import Testing

@testable import EnsydoKit

private let server = ProcessInfo.processInfo.environment["ENSYDO_TEST_SERVER"].flatMap {
  URL(string: $0)
}

/// Two people and a list of theirs, against a real server, as in `AccountTests`.
@MainActor
@Suite(.enabled(if: server != nil), .aFew)
struct SharedListTests {
  private func person(_ name: String) async throws -> (session: Session, email: String) {
    let s = Session(
      keys: MemoryKeys(),
      folder: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
    await s.start()
    let email = "\(name)-\(UUID().uuidString.lowercased())@example.com"
    let at = try #require(server)
    try #require(await s.signUp(server: at, email: email, password: "correct horse battery") == .signedIn)
    return (s, email)
  }

  /// The screen once it meets `is`, syncing meanwhile as the app does; what it was last if that
  /// takes over 15 s.
  private func screen<M: Decodable & Sendable>(
    _ s: Session, _ key: ScreenKey, as _: M.Type = M.self, _ is: (M) -> Bool
  ) async throws -> M {
    let model = ScreenModel<M>(key, s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    for round in 0..<750 {
      if let m = model.shown.model, `is`(m) { return m }
      if round % 25 == 24 { await s.sync() }
      try await Task.sleep(for: .milliseconds(20))
    }
    Issue.record("\(M.self) never got there")
    return try #require(model.shown.model)
  }

  // @feature:share.invite
  // @feature:share.members
  // @feature:comments.add
  // @feature:attachments.add
  // @feature:share.assign
  // @feature:tasks.assign
  @Test func aListIsSharedAndWorkedOnTogether() async throws {
    let (ann, annsEmail) = try await person("ann")
    let (ben, bensEmail) = try await person("ben")
    let list = try #require(await ann.createList("Summer at the lake"))
    let task = try #require(await ann.add("Book the cabin", from: .list(list)))

    // Ben can be found once his app has given the server his key, by itself after signing up.
    let inviting = Inviting(list, ann.sharing, language: "en")
    var invited = false
    for _ in 0..<50 where !invited {
      invited = await inviting.invite(" \(bensEmail) ", viewer: false)
      if !invited {
        await inviting.answer(false)
        try await Task.sleep(for: .milliseconds(200))
      }
    }
    #expect(invited)
    #expect(inviting.sent.map(\.email) == [bensEmail])
    let asked = try await screen(ann, .page(.members(list)), as: Members.self) {
      $0.people.contains { $0.invited }
    }
    #expect(asked.people.first { $0.invited }?.email == bensEmail)

    let offered = try await screen(ben, .page(.invitations), as: Invitations.self) {
      !$0.invitations.isEmpty
    }
    let invitation = try #require(offered.invitations.first)
    #expect(invitation.list == "Summer at the lake")
    #expect(invitation.email == annsEmail)
    let joined = try #require(await ben.answering.accept(invitation, name: "Ben"))
    #expect(joined == .init(list: list, routines: false))
    let shared = try await screen(ben, .list(list), as: ListScreen.self) {
      !$0.parts.flatMap(\.rows).isEmpty
    }
    #expect(shared.parts.flatMap(\.rows).map(\.task.title) == ["Book the cabin"])

    // Ann gives Ben the task: his card says so and his row shows him; then nobody has it.
    let people = Assignees(ann.hub)
    let looking = Task { await people.run(list) }
    defer { looking.cancel() }
    for _ in 0..<250 where people.people.count < 2 { try await Task.sleep(for: .milliseconds(20)) }
    let him = try #require(people.people.first { !$0.me })
    ann.assign([task], to: him.id)
    let his = try await screen(ben, .task(task), as: TaskCard.self) { $0.assignee != nil }
    #expect(his.assignee?.you == true)
    let named = try await screen(ann, .list(list), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).first?.task.who?.name == "Ben"
    }
    #expect(named.parts.flatMap(\.rows).first?.task.who?.id == him.id)
    ann.assign([task], to: nil)
    _ = try await screen(ben, .task(task), as: TaskCard.self) { $0.assignee == nil }

    // A comment that comes with its file, which the other can read.
    let words = Data("Two nights, with a boat.".utf8)
    let offer = try #require(await ben.files.take(words, name: "offer.txt", type: "text/plain"))
    ben.files.add([offer], toCommentOn: task)
    ben.draft("What about this one?", on: task)
    _ = try await screen(ben, .task(task), as: TaskCard.self) { $0.draft != nil }
    #expect(await ben.commentWithFiles(on: task, "What about this one?"))
    // Its card, open or not, doesn't have the words again.
    #expect(try await screen(ben, .task(task), as: TaskCard.self) { $0.draft == nil }.draft == nil)
    #expect(ben.files.comments[task] == nil)
    let card = try await screen(ann, .task(task), as: TaskCard.self) {
      $0.comments.first?.files.isEmpty == false && $0.comments.first?.name == "Ben"
    }
    let comment = try #require(card.comments.first)
    #expect((comment.body, comment.name, comment.own) == ("What about this one?", "Ben", false))
    #expect(comment.unread)
    let opened = try #require(await ann.files.open(comment.files[0], of: comment.id))
    #expect(opened.url.lastPathComponent == "offer.txt")
    #expect(try Data(contentsOf: opened.url) == words)
    ann.files.close(opened)
    #expect(!FileManager.default.fileExists(atPath: opened.url.path))

    // A file on the task, taken off and back again.
    let plan = try #require(
      await ann.files.take(Data(repeating: 7, count: 300_000), name: "plan.bin", type: ""))
    ann.files.attach([plan], to: task)
    let attached = try await screen(ann, .task(task), as: TaskCard.self) { !$0.attachments.isEmpty }
    #expect(ann.files.uploads.isEmpty)
    let file = try #require(attached.attachments.first)
    #expect((file.name, file.size) == ("plan.bin", 300_000))
    ann.files.remove(file.id, from: task)
    _ = try await screen(ann, .task(task), as: TaskCard.self) { $0.attachments.isEmpty }
    ann.files.restore(file.id, to: task)
    _ = try await screen(ann, .task(task), as: TaskCard.self) { !$0.attachments.isEmpty }

    // What Ben did is new to Ann.
    let news = try await screen(ann, .page(.updates(opened: 0)), as: Updates.self) { !$0.cards.isEmpty }
    #expect(news.cards.allSatisfy { $0.task?.listName == "Summer at the lake" })

    // Taken out, he has it no more.
    let member = try #require(
      try await screen(ann, .page(.members(list)), as: Members.self) {
        $0.people.contains { !$0.me && !$0.invited }
      }.people.first { !$0.me })
    #expect(await ann.sharing.remove(list, member.id) == [])
    let left = try await screen(ben, .browse, as: Browse.self) { b in
      !b.areas.flatMap(\.lists).contains { $0.id == list }
    }
    #expect(!left.areas.flatMap(\.lists).contains { $0.id == list })
    #expect(ann.problem == nil)
  }

  // @feature:groups.manage
  @Test func aGroupIsMadeAndRun() async throws {
    let (ann, _) = try await person("ann")
    let (ben, bensEmail) = try await person("ben")
    #expect(await ann.sharing.createGroup("Family") == nil)
    let made = try await screen(ann, .page(.groups), as: Groups.self) { !$0.groups.isEmpty }
    let group = try #require(made.groups.first)
    #expect(group.name == "Family")
    #expect(group.mine)
    #expect(group.people.map(\.me) == [true])

    let inviting = Inviting(.group(group.id), ann.sharing, language: "en")
    var invited = false
    for _ in 0..<50 where !invited {
      invited = await inviting.invite(bensEmail, viewer: false)
      if !invited {
        await inviting.answer(false)
        try await Task.sleep(for: .milliseconds(200))
      }
    }
    #expect(invited)
    let asked = try await screen(ann, .page(.groups), as: Groups.self) {
      $0.groups.first?.people.count == 2
    }
    let him = try #require(asked.groups.first?.people.last)
    #expect(him.invited && him.canWithdraw && !him.canManage)
    #expect(inviting.suggestions(String(bensEmail.prefix(6)), in: try #require(asked.groups.first)).isEmpty)
    await inviting.invite(bensEmail, viewer: false)
    #expect(inviting.problem == .alreadyMember)

    #expect(await ann.sharing.remove(him.id, fromGroup: group.id) == nil)
    #expect(await ann.sharing.renameGroup(group.id, "Us") == nil)
    _ = try await screen(ann, .page(.groups), as: Groups.self) {
      $0.groups.first?.name == "Us" && $0.groups.first?.people.count == 1
    }
    #expect(await ann.sharing.endGroup(group.id) == nil)
    _ = try await screen(ann, .page(.groups), as: Groups.self) { $0.groups.isEmpty }
    _ = await ann.signOut(force: true)
    _ = await ben.signOut(force: true)
  }
}
