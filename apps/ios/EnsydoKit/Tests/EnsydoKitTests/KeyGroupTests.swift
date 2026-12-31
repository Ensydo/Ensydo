import Foundation
import Testing

@testable import EnsydoKit

@Suite struct KeyGroupTests {
  private let named = "TEAM000000.com.ensydo.ios"

  @Test func aBuildOfItsTeamKeepsTheGroupItNames() {
    var asked = false
    let group = KeyGroup.pick(named: named, refused: { _ in false }, own: { asked = true; return "other" })
    #expect(group == named)
    #expect(!asked)
  }

  @Test func oneSignedAgainTakesItsOwn() {
    let group = KeyGroup.pick(
      named: named, refused: { $0 == named }, own: { "OTHER00000.com.example.tasks" })
    #expect(group == "OTHER00000.com.example.tasks")
  }

  @Test func oneBuiltWithoutANameTakesItsOwn() {
    for name in [nil, ""] {
      #expect(KeyGroup.pick(named: name, refused: { _ in false }, own: { "T.app" }) == "T.app")
    }
  }

  @Test func neverTheGroupTheShareExtensionReads() {
    for own in ["group.com.ensydo.ios", "group.com.ensydo.ios.OTHER00000", "", nil] {
      #expect(KeyGroup.pick(named: named, refused: { _ in true }, own: { own }) == nil)
    }
  }
}
