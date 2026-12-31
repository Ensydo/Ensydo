import Foundation
import Testing

@testable import EnsydoKit

@Suite struct KeyGroupTests {
  private let named = "TEAM000000.com.ensydo.ios"
  private let app = "com.example.tasks"

  /// `in`: the groups iOS lets the app into, the first where a new key lands.
  private func pick(_ named: String?, in groups: [String]) -> String? {
    KeyGroup.pick(
      named: named, app: app, refused: { !groups.contains($0) }, first: { groups.first ?? "" })
  }

  @Test func aBuildOfItsTeamKeepsTheGroupItNames() {
    var asked = false
    let group = KeyGroup.pick(
      named: named, app: app, refused: { _ in false },
      first: {
        asked = true
        return "other"
      })
    #expect(group == named)
    #expect(!asked)
  }

  /// Whatever the tool that signed it lists first: the next one, over the same app, finds the keys.
  @Test func oneSignedAgainUsesItsOwnIdentifier() {
    let own = "OTHER00000.com.example.tasks"
    for first in ["OTHER00000.*", "OTHER00000.shared", own] {
      #expect(pick(named, in: [first, own]) == own)
    }
    #expect(pick(nil, in: ["OTHER00000.*", own]) == own)
    #expect(pick("", in: ["OTHER00000.*", own]) == own)
  }

  @Test func theFirstOneWhereItsIdentifierIsNone() {
    #expect(pick(named, in: ["OTHER00000.*"]) == "OTHER00000.*")
  }

  @Test func neverTheGroupTheShareExtensionReads() {
    for first in ["group.com.ensydo.ios", "group.com.ensydo.ios.OTHER00000", ""] {
      #expect(pick(named, in: [first]) == nil)
    }
  }

  private struct Locked: Error {}

  /// Started by a reminder's button before the first unlock: once it's unlocked, the same process works.
  @Test func whatCouldntBeFoundIsTriedAgain() throws {
    let tries = MemoryKeys()
    let group = FoundOnce<String> {
      if tries.read("tried") == nil {
        tries.write("tried", Data())
        throw Locked()
      }
      if tries.read("found") != nil { throw Locked() }
      tries.write("found", Data())
      return "T.app"
    }
    #expect(throws: Locked.self) { try group.get() }
    #expect(try group.get() == "T.app")
    #expect(try group.get() == "T.app")
  }
}
