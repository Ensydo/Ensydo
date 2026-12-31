import Foundation
import Testing

@testable import EnsydoKit

// @feature:onboarding.plus-drag-demo
@MainActor
struct PlusDemoTests {
  private func empty() throws -> UserDefaults {
    let name = "plus-\(UUID().uuidString)"
    let own = try #require(UserDefaults(suiteName: name))
    own.removePersistentDomain(forName: name)
    return own
  }

  @Test func itsDueOnceAfterTheThirdTap() throws {
    let kept = try empty()
    let demo = PlusDemo(kept: kept)
    demo.tapped()
    demo.tapped()
    #expect(!demo.due)
    // Counted over starts.
    let second = PlusDemo(kept: kept)
    second.tapped()
    #expect(second.due)
    second.finish()
    #expect(!second.due)
    let third = PlusDemo(kept: kept)
    for _ in 0..<5 { third.tapped() }
    #expect(!third.due)
  }

  @Test func draggedBeforeItNeverPlays() throws {
    let demo = PlusDemo(kept: try empty())
    demo.tapped()
    demo.finish()
    for _ in 0..<3 { demo.tapped() }
    #expect(!demo.due)
  }
}
