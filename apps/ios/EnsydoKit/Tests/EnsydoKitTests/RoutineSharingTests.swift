import Foundation
import Testing

@testable import EnsydoKit

/// Sharing a routine with people: what the sheet sends and what comes back. With someone to share
/// with, it's in `SharedListTests`.
extension SessionTests {
  @Test func aSharesScreenIsKeyedAsTheCoreWritesIt() {
    #expect(
      ScreenKey.routineShare("r").json == ["screen": "routineShare", "id": "r"])
    let picks = [
      RoutineShare.Pick(id: "u1", watches: true), .init(id: "u2"), .init(email: "a@example.com"),
    ]
    #expect(
      ScreenKey.routineShare("r", picks, .each).json == [
        "screen": "routineShare", "id": "r", "mode": "each",
        "picks": [["id": "u1", "watches": true], ["id": "u2"], ["email": "a@example.com"]],
      ])
    // Nobody ticked isn't the same as nothing picked yet.
    #expect(
      ScreenKey.routineShare("r", []).json == ["screen": "routineShare", "id": "r", "picks": []])
  }

  // @feature:habits.share
  @Test func anAddressIsTickedAndTakenOutAgain() async throws {
    let s = try await started()
    let editor = RoutineEditor(s)
    editor.start()
    editor.name = "Run"
    let id = try #require(await editor.save())
    let sharing = RoutineSharing(id, s)
    sharing.start()
    defer { sharing.stop() }
    await until { sharing.current }
    #expect(sharing.sheet?.name == "Run" && sharing.sheet?.opens == .people && sharing.ready)
    #expect(sharing.sheet?.action == .share && !sharing.canShare && !sharing.share())

    sharing.add("  ")
    #expect(sharing.current)
    sharing.add(" ana@example.com ")
    // The sheet of before stays till the next is there, and can't be shared.
    #expect(!sharing.current && sharing.sheet?.name == "Run" && !sharing.canShare)
    await until { sharing.current }
    let ana = try #require(sharing.sheet?.people.first)
    #expect(ana.byEmail && ana.name == "ana@example.com" && sharing.ticked(ana))
    #expect(sharing.sheet?.byEmail == ["ana@example.com"])
    #expect(sharing.sheet?.action == .shareWith(1, "ana@example.com"))
    #expect(sharing.sheet?.inList == true && sharing.sheet?.mode == .together)
    #expect(sharing.sheet?.note?.contains { $0.part == .yours } == true)

    sharing.count(.each)
    await until { sharing.current }
    #expect(sharing.sheet?.mode == .each && sharing.sheet?.byEmail == ["ana@example.com"])

    // Without an account the core shares nothing.
    #expect(sharing.canShare && sharing.share())
    await until { s.problem != nil }
    s.problem = nil
    #expect(s.undoable == nil && s.shareAsks.isEmpty)
    sharing.tick(ana)
    await until { sharing.current }
    #expect(sharing.sheet?.byEmail.isEmpty == true && !sharing.canShare)
  }

  // @feature:share.routines
  @Test func whatSharingAsksWaitsForItsAnswer() async throws {
    let s = try await started()
    let changed: JSON = [
      "ask": "keyChanged", "list": "l", "listName": "Run", "email": "ben@example.com",
      "name": "Ben", "fingerprint": "abcd",
    ]
    let nobody: JSON = [
      "ask": "noAccount", "list": "l", "listName": "Run", "email": "ana@example.com", "name": "",
      "discovery": true, "invites": "email",
    ]
    let call: JSON = [
      "call": "routineShared", "id": "r", "name": "Run",
      "toast": ["toast": "invited", "names": ["Cleo", ""], "listName": "Run"],
      "asks": [changed, nobody],
    ]
    // Said and asked although one of its changes failed: that's not a problem of its own.
    s.noted(.done(call: call, error: "offline"))
    #expect(s.problem == nil)
    #expect(s.undoable?.kind == "routineInvited" && s.undoable?.canUndo == false)
    #expect(s.undoable?.names == ["Cleo", ""] && s.undoable?.list == "Run")
    #expect(
      s.shareAsks.map(\.question) == [
        .keyChanged(email: "ben@example.com", fingerprint: "abcd"),
        .noAccount(email: "ana@example.com", mode: .email, discovery: true),
      ])
    // As it came: the core trusts the key that was shown.
    #expect(s.shareAsks.map(\.json) == [changed, nobody])

    let first = try #require(s.shareAsks.first)
    s.answer(first, false)
    s.answer(first, true)
    #expect(s.shareAsks.count == 1)
    s.noted(
      .done(call: ["call": "routineShared", "id": "r", "toast": ["toast": "failed"]], error: "x"))
    #expect(s.undoable?.kind == "routineInviteFailed" && s.problem == nil)
    // Nothing else to say: then what went wrong.
    s.noted(.done(call: ["call": "routineAnswered", "list": "l"], error: "offline"))
    #expect(s.problem == "offline")
    s.problem = nil
    // Without its fingerprint there's nothing to trust.
    s.noted(
      .done(
        call: ["call": "routineShared", "asks": [["ask": "keyChanged", "email": "ben@example.com"]]],
        error: nil))
    #expect(s.undoable?.kind == "routineInviteFailed" && s.shareAsks.count == 1)
    // They're of this account.
    s.close()
    #expect(s.shareAsks.isEmpty)
  }
}
