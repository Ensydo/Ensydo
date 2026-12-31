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
    _ s: Session, _ key: ScreenKey, as _: M.Type = M.self,
    at: SourceLocation = #_sourceLocation, _ is: (M) -> Bool
  ) async throws -> M {
    let model = ScreenModel<M>(key, s.hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    for round in 0..<750 {
      if let m = model.shown.model, `is`(m) { return m }
      if round % 25 == 24 { await s.sync() }
      try await Task.sleep(for: .milliseconds(20))
    }
    Issue.record("\(M.self) never got there", sourceLocation: at)
    return try #require(model.shown.model, sourceLocation: at)
  }

  /// 15 s at most; what's checked next says what was missing.
  private func until(_ met: () -> Bool) async {
    for _ in 0..<750 where !met() { try? await Task.sleep(for: .milliseconds(20)) }
  }

  // @feature:history.drafts
  // @feature:tasks.unsaved-drafts
  // @feature:backup.restore
  @Test func aChangeToATaskDeletedElsewhereIsKept() async throws {
    let (one, email) = try await person("one")
    let inbox = try #require(await screen(one, .browse, as: Browse.self) { $0.inbox != nil }.inbox)
    let titles = ["Call Ana", "Renew the passport"]
    for title in titles { await one.add(title, from: .list(inbox.id)) }
    let rows = try await screen(one, .list(inbox.id), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).count == 2
    }.parts.flatMap(\.rows)
    #expect(await one.sync())

    let two = Session(
      keys: MemoryKeys(),
      folder: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
    await two.start()
    let at = try #require(server)
    #expect(await two.signIn(server: at, email: email, password: "correct horse battery") == .signedIn)
    _ = try await screen(two, .list(inbox.id), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).count == 2
    }
    #expect(try await screen(two, .drafts, as: Drafts.self) { _ in true }.drafts.isEmpty)

    // Gone for good on one, changed on the other before it knows.
    one.trash(rows.map(\.id))
    _ = try await screen(one, .trash, as: Bin.self) { $0.tasks?.count == 2 }
    for row in rows {
      one.purge(task: row.id)
      one.forget(try #require(one.undoable))
    }
    _ = try await screen(one, .trash, as: Bin.self) { $0.isEmpty }
    #expect(await one.sync())
    for row in rows.map(\.task) { two.retitle(row, row.title + " again") }

    let kept = try await screen(two, .drafts, as: Drafts.self) { $0.drafts.count == 2 }
    for row in kept.drafts {
      #expect(titles.contains { row.title.hasPrefix($0) })
      #expect(row.fate.moved != true && row.changes.map(\.what).contains("title"))
      #expect(row.days == 0 && row.list?.inbox == true)
    }
    // Its note says so, with nothing to undo.
    for _ in 0..<500 where two.undoable?.draft == nil { try await Task.sleep(for: .milliseconds(10)) }
    let note = try #require(two.undoable)
    #expect(note.kind == "draftDeleted" && !note.canUndo)
    #expect(kept.drafts.contains { $0.id == note.draft && $0.title == note.name })

    let back = kept.drafts[0]
    // Tapped twice before its row is gone: one task all the same.
    for _ in 0..<2 { two.restore(draft: back.id, inbox: try #require(kept.inbox)) }
    let left = try await screen(two, .drafts, as: Drafts.self) { $0.drafts.count == 1 }
    let there = try await screen(two, .list(inbox.id), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).count == 1
    }
    #expect(there.parts.flatMap(\.rows).first?.task.title == back.title)
    #expect(await two.sync())
    let once = try await screen(two, .list(inbox.id), as: ListScreen.self) { _ in true }
    #expect(once.parts.flatMap(\.rows).count == 1)
    two.letGo(draft: left.drafts[0].id)
    #expect(try await screen(two, .drafts, as: Drafts.self) { $0.drafts.isEmpty }.drafts.isEmpty)
    // The restored one is an ordinary task: the other phone has it too.
    let again = try await screen(one, .list(inbox.id), as: ListScreen.self) {
      $0.parts.flatMap(\.rows).count == 1
    }
    #expect(again.parts.flatMap(\.rows).first?.task.title == back.title)
    two.close()
    one.close()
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
    // @feature:lists.notifications
    #expect(shared.notify == "default")
    ben.notify(ofList: list, "mine")
    _ = try await screen(ben, .list(list), as: ListScreen.self) { $0.notify == "mine" }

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

    // The list can be filtered by who has its tasks.
    let kept = try #require(UserDefaults(suiteName: UUID().uuidString))
    let page = Listing(list, ann.hub, kept: kept)
    page.filter.tap(person: him.id)
    let watching = Task { await page.run() }
    defer { watching.cancel() }
    func offers() -> ListFilters? { page.shown.model?.filters }
    for _ in 0..<250 where offers()?.person == nil { try await Task.sleep(for: .milliseconds(20)) }
    #expect(offers()?.person?.person.name == "Ben")
    #expect(offers()?.person?.person.pick == .only)
    #expect(page.shown.model?.parts.flatMap(\.rows).map(\.task.title) == ["Book the cabin"])
    watching.cancel()
    page.filter.tap(person: him.id)
    let without = Task { await page.run() }
    defer { without.cancel() }
    for _ in 0..<250 where offers()?.person?.person.pick != .without {
      try await Task.sleep(for: .milliseconds(20))
    }
    #expect(page.shown.model?.parts.flatMap(\.rows).isEmpty == true)

    ann.assign([task], to: nil)
    _ = try await screen(ben, .task(task), as: TaskCard.self) { $0.assignee == nil }

    // A comment that comes with its file, which the other can read.
    // @feature:updates.shared-notices
    // Ann, with the app in view, is told of it.
    ann.visible(true)
    let words = Data("Two nights, with a boat.".utf8)
    let offer = try #require(await ben.files.take(words, name: "offer.txt", type: "text/plain"))
    ben.files.add([offer], toCommentOn: task)
    ben.draft("What about this one?", on: task)
    _ = try await screen(ben, .task(task), as: TaskCard.self) { $0.draft != nil }
    #expect(await ben.commentWithFiles(on: task, "What about this one?"))
    func told() -> News.Item? { ann.news.others?.items.first { $0.kind == "comment" } }
    for _ in 0..<500 where told() == nil { try await Task.sleep(for: .milliseconds(20)) }
    #expect(told()?.taskId == task)
    #expect((told()?.by?.name, told()?.subject) == ("Ben", "Book the cabin"))
    #expect(told()?.line == "What about this one?")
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

    let member = try #require(
      try await screen(ann, .page(.members(list)), as: Members.self) {
        $0.people.contains { !$0.me && !$0.invited }
      }.people.first { !$0.me })

    // Only to look at it, his card has no field for its notes; and a write all the same (what was
    // typed as it changed) never reaches Ann.
    // @feature:tasks.description
    #expect(await ann.sharing.setRole(list, member.id, viewer: true) == nil)
    let watched = try await screen(ben, .task(task), as: TaskCard.self) { $0.viewOnly == true }
    ben.note(watched.row, "Mine", over: watched.body)
    #expect(await ben.sync())
    ann.note(card.row, "Hers", over: card.body)
    #expect(await ann.sync())
    #expect(try await screen(ann, .task(task), as: TaskCard.self) { $0.body != "" }.body == "Hers")
    _ = try await screen(ben, .task(task), as: TaskCard.self) { $0.body.contains("Hers") }

    // Taken out, he has it no more.
    #expect(await ann.sharing.remove(list, member.id) == [])
    let left = try await screen(ben, .browse, as: Browse.self) { b in
      !b.areas.flatMap(\.lists).contains { $0.id == list }
    }
    #expect(!left.areas.flatMap(\.lists).contains { $0.id == list })
    #expect(ann.problem == nil)
  }

  // @feature:share.look-only
  @Test func aListIsLookedAtAndChangedAndLookedAtAgain() async throws {
    let (ann, _) = try await person("ann")
    let (ben, bensEmail) = try await person("ben")
    let list = try #require(await ann.createList("Trip"))
    let task = try #require(await ann.add("Book the cabin", from: .list(list)))
    #expect(await ann.sync())

    let inviting = Inviting(list, ann.sharing, language: "en")
    var invited = false
    for _ in 0..<50 where !invited {
      invited = await inviting.invite(bensEmail, viewer: true)
      if !invited {
        await inviting.answer(false)
        try await Task.sleep(for: .milliseconds(200))
      }
    }
    #expect(invited)
    let offered = try await screen(ben, .page(.invitations), as: Invitations.self) {
      !$0.invitations.isEmpty
    }
    let one = try #require(offered.invitations.first)
    #expect(one.kind == .look)
    #expect(await ben.answering.accept(one)?.list == list)

    // It says so wherever it's shown.
    let page = try await screen(ben, .list(list), as: ListScreen.self) {
      !$0.parts.flatMap(\.rows).isEmpty
    }
    #expect(page.lookOnly == true && !page.canAddSection)
    let row = try #require(page.parts.flatMap(\.rows).first?.task)
    #expect(row.lookOnly == true)
    let browse = try await screen(ben, .browse, as: Browse.self) {
      $0.areas.flatMap(\.lists).contains { $0.id == list }
    }
    #expect(browse.areas.flatMap(\.lists).first { $0.id == list }?.lookOnly == true)

    // Now to change it: he does, and is made one who looks before that went out.
    let ben2 = try #require(
      try await screen(ann, .page(.members(list)), as: Members.self) {
        $0.people.contains { !$0.me && !$0.invited }
      }.people.first { !$0.me })
    #expect(ben2.looks && ben2.canSetRole == true)
    #expect(await ann.sharing.setRole(list, ben2.id, viewer: false) == nil)
    let mine = try await screen(ben, .list(list), as: ListScreen.self) { $0.lookOnly != true }
    let changed = try #require(mine.parts.flatMap(\.rows).first?.task)
    #expect(await ann.sharing.setRole(list, ben2.id, viewer: true) == nil)
    ben.retitle(changed, "Book the boat")

    let kept = try await screen(ben, .drafts, as: Drafts.self) { !$0.lookOnly.isEmpty }
    #expect(kept.drafts.map(\.title) == ["Book the boat"])
    #expect(kept.drafts.first?.fate.viewed == true)
    let said = try #require(kept.lookOnly.first)
    #expect(said.list?.name == "Trip" && said.kept == 1 && said.gone.isEmpty)
    let back = try await screen(ben, .list(list), as: ListScreen.self) {
      $0.lookOnly == true && $0.parts.flatMap(\.rows).first?.task.title == "Book the cabin"
    }
    #expect(back.parts.flatMap(\.rows).map(\.task.id) == [task])
    // Read: it isn't said again, and the draft stays.
    ben.told(said)
    let after = try await screen(ben, .drafts, as: Drafts.self) { $0.lookOnly.isEmpty }
    #expect(after.drafts.count == 1)
    #expect(await ann.sync())
    let hers = try await screen(ann, .list(list), as: ListScreen.self) { _ in true }
    #expect(hers.parts.flatMap(\.rows).first?.task.title == "Book the cabin")
    ann.close()
    ben.close()
  }

  // @feature:habits.watch
  @Test func someoneElsesRoutineIsFiledAndLeft() async throws {
    let (ann, _) = try await person("ann")
    let (ben, bensEmail) = try await person("ben")
    let list = try #require(await ann.createList("Water the plants"))
    let editor = RoutineEditor(ann)
    editor.start()
    editor.name = "Water the plants"
    editor.change(.list(list))
    _ = try #require(await editor.save())
    let inviting = Inviting(list, ann.sharing, language: "en")
    var invited = false
    for _ in 0..<50 where !invited {
      invited = await inviting.invite(bensEmail, viewer: true)
      if !invited {
        await inviting.answer(false)
        try await Task.sleep(for: .milliseconds(200))
      }
    }
    #expect(invited)
    let offered = try await screen(ben, .page(.invitations), as: Invitations.self) {
      !$0.invitations.isEmpty
    }
    let invitation = try #require(offered.invitations.first)
    _ = try #require(await ben.answering.accept(invitation, name: "Ben"))

    let page = try await screen(ben, .routines(), as: RoutinesPage.self) {
      $0.groups.flatMap(\.routines).first?.watching == true
    }
    let id = try #require(page.groups.flatMap(\.routines).first?.id)
    ben.change(.add("Home"))
    let seen = try await screen(ben, .routine(id), as: RoutineDetails.self) {
      $0.fileIn?.isEmpty == false
    }
    #expect(seen.category == nil && seen.shared == true)
    let home = try #require(seen.fileIn?.first?.id)
    ben.file(routine: id, in: home)
    _ = try await screen(ben, .routine(id), as: RoutineDetails.self) { $0.category == home }
    ben.file(routine: id, in: nil)
    _ = try await screen(ben, .routine(id), as: RoutineDetails.self) { $0.category == nil }

    // @feature:lists.menu
    let link = try #require(await ben.link(toList: list))
    let at = try #require(server)
    #expect(link.absoluteString.hasPrefix("\(at.absoluteString)/l/"))

    ben.leaveRoutine(id)
    for _ in 0..<500 where ben.undoable == nil { try await Task.sleep(for: .milliseconds(20)) }
    #expect(ben.undoable?.kind == "routineUnwatched")
    #expect(ben.undoable?.name == "Water the plants" && ben.undoable?.canUndo == false)
    _ = try await screen(ben, .routines(), as: RoutinesPage.self) {
      $0.groups.flatMap(\.routines).isEmpty
    }
    // Ann still has it.
    #expect(await ann.sync())
    let hers = try await screen(ann, .routines(), as: RoutinesPage.self) { _ in true }
    #expect(hers.groups.flatMap(\.routines).map(\.name) == ["Water the plants"])
    #expect(ben.problem == nil)
    ann.close()
    ben.close()
  }

  // @feature:habits.share
  // @feature:share.routines
  @Test func aRoutineIsSharedWithPeople() async throws {
    let (ann, _) = try await person("ann")
    let (ben, bensEmail) = try await person("ben")
    let editor = RoutineEditor(ann)
    editor.start()
    editor.name = "Water the plants"
    let made = try #require(await editor.save())
    let alone = try await screen(ann, .routine(made), as: RoutineDetails.self) { _ in true }
    #expect(alone.sharedWith?.isEmpty != false)

    // Ben's key can take a moment to be there: until then it asks whether to send an email.
    var id = made
    for _ in 0..<50 where ann.undoable?.kind != "routineInvited" {
      let sharing = RoutineSharing(id, ann)
      sharing.start()
      await until { sharing.current && sharing.ready }
      if sharing.sheet?.people.contains(where: { $0.email == bensEmail && $0.ticked }) != true {
        sharing.add(bensEmail)
        await until { sharing.current }
      }
      #expect(sharing.share())
      sharing.stop()
      await until { ann.undoable?.kind == "routineInvited" || !ann.shareAsks.isEmpty }
      for ask in ann.shareAsks { ann.answer(ask, false) }
      // In a list of its own it's another routine, which the page can say a moment later.
      let there = ann.undoable?.kind == "routineInvited"
      let page = try await screen(ann, .routines(), as: RoutinesPage.self) {
        let ids = $0.groups.flatMap(\.routines).map(\.id)
        return ids.count == 1 && !(there && ids == [made])
      }
      id = try #require(page.groups.flatMap(\.routines).first?.id)
      if ann.undoable?.kind != "routineInvited" { try await Task.sleep(for: .milliseconds(200)) }
    }
    #expect(ann.undoable?.kind == "routineInvited")

    let offered = try await screen(ben, .page(.invitations), as: Invitations.self) {
      !$0.invitations.isEmpty
    }
    let invitation = try #require(offered.invitations.first)
    _ = try #require(await ben.answering.accept(invitation, name: "Ben"))
    let his = try await screen(ben, .routines(), as: RoutinesPage.self) {
      !$0.groups.flatMap(\.routines).isEmpty
    }
    let shown = try #require(his.groups.flatMap(\.routines).first)
    #expect(shown.name == "Water the plants" && !shown.watching)
    let hers = try await screen(ann, .routine(id), as: RoutineDetails.self) {
      $0.sharedWith?.count == 1
    }
    #expect(hers.sharedWith?.first?.name.isEmpty == false)

    // Who did what: theirs together, by day and by person.
    #expect(hers.people?.together == true)
    #expect(hers.people?.byPerson.count == 2)
    let today = try #require(hers.people?.days.first?.date)
    ann.tap(routine: id, on: today, .ring)
    let did = try await screen(ben, .routine(shown.id), as: RoutineDetails.self) {
      $0.people?.days.first?.people.isEmpty == false
    }
    #expect(did.people?.days.first?.count == 1)
    #expect(did.people?.byPerson.first { !$0.person.you }?.count == 1)
    #expect(did.people?.canLeave == false)

    // Counted each, it's hers alone until he joins.
    let counting = RoutineSharing(id, ann)
    counting.start()
    await until { counting.current && counting.ready }
    counting.count(.each)
    await until { counting.current }
    // Who's in it is still known: it isn't asked again at every change.
    #expect(counting.ready)
    #expect(counting.sheet?.action == .save)
    #expect(counting.share())
    counting.stop()
    let each = try await screen(ben, .routine(shown.id), as: RoutineDetails.self) {
      $0.people?.notIn.contains(where: \.you) == true
    }
    #expect(each.people?.together == false)
    ben.joinRoutine(shown.id)
    let joined = try await screen(ben, .routine(shown.id), as: RoutineDetails.self) {
      $0.people?.joined.contains(where: \.person.you) == true
    }
    #expect(joined.people?.canLeave == true)
    ben.joinRoutine(shown.id, false)
    _ = try await screen(ben, .routine(shown.id), as: RoutineDetails.self) {
      $0.people?.notIn.contains(where: \.you) == true
    }

    // Now he only watches.
    let sharing = RoutineSharing(id, ann)
    sharing.start()
    // Not before it's known who's in it: they'd be taken out by whom is ticked then.
    await until { sharing.current && sharing.ready }
    let row = try #require(sharing.sheet?.people.first { $0.ticked })
    sharing.set(row, watches: true)
    await until { sharing.current }
    #expect(sharing.watches(row) && sharing.share())
    sharing.stop()
    _ = try await screen(ben, .routines(), as: RoutinesPage.self) {
      $0.groups.flatMap(\.routines).first?.watching == true
    }

    // And not at all.
    let ending = RoutineSharing(id, ann)
    ending.start()
    await until { ending.current && ending.ready }
    let last = try #require(ending.sheet?.people.first { $0.ticked })
    ending.tick(last)
    await until { ending.current }
    #expect(ending.share())
    ending.stop()
    _ = try await screen(ben, .routines(), as: RoutinesPage.self) {
      $0.groups.flatMap(\.routines).isEmpty
    }
    #expect(ann.problem == nil && ben.problem == nil)
    ann.close()
    ben.close()
  }

  // @feature:share.routines
  @Test func anAddressNobodyHasCantBeInvitedWithoutMail() async throws {
    let (ann, _) = try await person("ann")
    let editor = RoutineEditor(ann)
    editor.start()
    editor.name = "Water the plants"
    let made = try #require(await editor.save())
    let sharing = RoutineSharing(made, ann)
    sharing.start()
    defer { sharing.stop() }
    await until { sharing.current && sharing.ready }
    sharing.add("nobody-\(UUID().uuidString.lowercased())@example.com")
    await until { sharing.canShare }
    #expect(sharing.share())
    // Said, not asked: Share emails whoever has no account.
    await until { ann.undoable != nil || !ann.shareAsks.isEmpty }
    #expect(ann.undoable?.kind == "routineInviteFailed" && ann.shareAsks.isEmpty)
    #expect(ann.problem == nil)
    ann.close()
  }

  // @feature:share.area
  // @feature:share.groups
  // @feature:share.agents
  @Test func anAreaIsSharedWithAGroupAndTakenBack() async throws {
    let (ann, _) = try await person("ann")
    #expect(await ann.sharing.createGroup("Family") == nil)
    let group = try #require(
      try await screen(ann, .page(.groups), as: Groups.self) { !$0.groups.isEmpty }.groups.first)

    let area = try #require(await ann.createArea("Home", personal: "Personal"))
    let list = try #require(await ann.createList("Garden"))
    ann.moveList(list, toArea: area)
    #expect(await ann.sync())
    let before = try await screen(ann, .page(.shareGroups(area)), as: ShareGroups.self) {
      !$0.addable.isEmpty
    }
    #expect(before.owner)
    #expect(before.linked.isEmpty)
    #expect(before.addable.map(\.name) == ["Family"])

    #expect(await ann.sharing.share(area, withGroup: group.id) == nil)
    let after = try await screen(ann, .page(.shareGroups(area)), as: ShareGroups.self) {
      !$0.linked.isEmpty
    }
    #expect(after.addable.isEmpty)
    #expect(after.linked.map(\.name) == ["Family"])

    let agent = try await ExternalAccess(ann).addAgent("Claude").get()
    #expect(await ann.sharing.add(agent: agent, to: area))
    let people = try await screen(ann, .page(.members(area)), as: Members.self) {
      $0.people.contains(where: \.agent)
    }
    #expect(people.people.first(where: \.agent)?.id == agent)

    #expect(await ann.sharing.unshare(area, withGroup: group.id))
    let left = try await screen(ann, .page(.shareGroups(area)), as: ShareGroups.self) {
      $0.linked.isEmpty && !$0.addable.isEmpty
    }
    #expect(left.addable.map(\.id) == [group.id])
    _ = await ann.signOut(force: true)
  }

  // @feature:share.groups
  // @feature:share.invitations
  @Test func aGroupIsJoinedWithItsList() async throws {
    let (ann, annsEmail) = try await person("ann")
    let (ben, bensEmail) = try await person("ben")
    let list = try #require(await ann.createList("Garden"))
    _ = try #require(await ann.add("Water the beans", from: .list(list)))
    #expect(await ann.sync())
    #expect(await ann.sharing.createGroup("Family") == nil)
    let group = try #require(
      try await screen(ann, .page(.groups), as: Groups.self) { !$0.groups.isEmpty }.groups.first)
    #expect(await ann.sharing.share(list, withGroup: group.id) == nil)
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

    let offered = try await screen(ben, .page(.invitations), as: Invitations.self) {
      !$0.toGroups.isEmpty
    }
    let one = try #require(offered.toGroups.first)
    #expect(one.group == "Family" && one.lists == 1 && one.email == annsEmail)
    #expect(one.canAccept && !one.keyChanged && !one.fingerprint.isEmpty)
    // The lists of a group aren't offered again one by one.
    #expect(offered.invitations.isEmpty)
    await ben.answering.accept(one, name: "Ben")
    #expect(ben.answering.failed == nil && ben.answering.changed == nil)
    let garden = try await screen(ben, .list(list), as: ListScreen.self) {
      !$0.parts.flatMap(\.rows).isEmpty
    }
    #expect(garden.parts.flatMap(\.rows).map(\.task.title) == ["Water the beans"])
    _ = try await screen(ben, .page(.invitations), as: Invitations.self) { $0.toGroups.isEmpty }
    let his = try await screen(ben, .page(.groups), as: Groups.self) { !$0.groups.isEmpty }
    #expect(his.groups.first?.name == "Family" && his.groups.first?.mine == false)
    _ = await ann.signOut(force: true)
    _ = await ben.signOut(force: true)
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
