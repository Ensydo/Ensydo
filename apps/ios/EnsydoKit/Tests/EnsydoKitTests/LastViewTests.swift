import Foundation
import Testing

@testable import EnsydoKit

struct LastViewTests {
  // @feature:views.reopen-last
  @Test func aViewIsKeptAsItsWordAndReadBack() {
    let list = "4c33dc4c-fabe-41c0-8757-de647e1a3d1a"
    let all: [LastView] =
      [.inbox, .list(list), .filter(list)] + LastView.Page.allCases.map(LastView.page)
    for view in all { #expect(LastView(view.word) == view) }
    #expect(LastView.page(.routines).word == "habits")
  }

  // @feature:views.reopen-last
  @Test func anotherWordOpensNothing() {
    for word in [nil, "tag:health", "start", "filter:", "area:1", "a view to come"] {
      #expect(LastView(word) == nil)
    }
  }

  // @feature:views.reopen-last
  @Test func aNewProfileForgetsIt() throws {
    let name = UUID().uuidString
    let kept = try #require(UserDefaults(suiteName: name))
    defer { kept.removePersistentDomain(forName: name) }
    #expect(LastView.kept(in: kept) == nil)
    LastView.page(.upcoming).keep(in: kept)
    #expect(LastView.kept(in: kept) == .page(.upcoming))
    LastView.forget(in: kept)
    #expect(LastView.kept(in: kept) == nil)
  }
}
