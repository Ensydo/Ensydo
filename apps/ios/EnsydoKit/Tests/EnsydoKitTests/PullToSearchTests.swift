import Foundation
import Testing

@testable import EnsydoKit

// @feature:search.open-shortcut
// @feature:search.pull-hint
@MainActor
struct PullToSearchTests {
  private func empty() throws -> UserDefaults {
    try #require(UserDefaults(suiteName: "pull-\(UUID().uuidString)"))
  }

  @Test func aPullFromTheTopOpensSearchOnce() throws {
    let pull = PullToSearch(kept: try empty())
    pull.down(atTop: true)
    #expect(!pull.pulled(40))
    #expect(pull.shown == 0.5)
    #expect(pull.pulled(80))
    #expect(!pull.pulled(120), "the same finger, further down")
    #expect(pull.opened == 1)
    pull.up()
    #expect(pull.shown == 0)
    #expect(!pull.pulled(100), "the page's own bounce")
    pull.down(atTop: true)
    #expect(pull.pulled(90))
    #expect(pull.opened == 2)
  }

  @Test func lettingGoEarlierOnlyTakesTheFieldBack() throws {
    let pull = PullToSearch(kept: try empty())
    pull.down(atTop: true)
    #expect(!pull.pulled(79))
    pull.up()
    #expect(pull.shown == 0)
    #expect(pull.opened == 0)
  }

  @Test func aFingerThatScrollsDoesntPull() throws {
    let pull = PullToSearch(kept: try empty())
    pull.down(atTop: false)
    #expect(!pull.pulled(100), "it scrolled up to the top")
    pull.up()
    pull.down(atTop: true)
    #expect(!pull.pulled(-30))
    #expect(!pull.pulled(100), "down the page first, and back")
    #expect(pull.shown == 0)
  }

  @Test func theHintComesThreeTimesAndOnAPageOnce() throws {
    let kept = try empty()
    let pull = PullToSearch(kept: kept)
    #expect(pull.peeks("Today"))
    #expect(pull.shown > 0.5)
    pull.peekOver()
    #expect(pull.shown == 0)
    #expect(!pull.peeks("Today"), "again in the same start")
    #expect(pull.peeks("Inbox"))
    pull.peekOver()
    let later = PullToSearch(kept: kept)
    #expect(later.peeks("Today"))
    later.peekOver()
    #expect(!later.peeks("Inbox"), "a fourth time")
    #expect(!PullToSearch(kept: kept).due("Upcoming"))
  }

  @Test func whoPulledNeedsNoHint() throws {
    let kept = try empty()
    let pull = PullToSearch(kept: kept)
    pull.down(atTop: true)
    #expect(pull.pulled(80))
    pull.up()
    #expect(!pull.due("Today"))
    #expect(!PullToSearch(kept: kept).due("Today"))
  }

  @Test func aFingerTakesTheHintOver() throws {
    let pull = PullToSearch(kept: try empty())
    #expect(pull.peeks("Today"))
    pull.down(atTop: true)
    #expect(!pull.pulled(0))
    #expect(pull.shown > 0.5, "it only touched")
    #expect(!pull.pulled(20))
    #expect(pull.shown == 0.25)
    pull.peekOver()
    #expect(pull.shown == 0.25, "the finger's")
    pull.up()
    pull.down(atTop: true)
    #expect(!pull.peeks("Inbox"), "a finger is on the page")
  }

  @Test func offItNeverShows() throws {
    #expect(!PullToSearch(kept: try empty(), hints: false).peeks("Today"))
  }
}
