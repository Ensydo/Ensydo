import Foundation
import Testing

@testable import EnsydoKit

// @feature:calendar.pinch-zoom
struct HourZoomTests {
  private func empty() throws -> UserDefaults {
    let name = "hours-\(UUID().uuidString)"
    let own = try #require(UserDefaults(suiteName: name))
    own.removePersistentDomain(forName: name)
    return own
  }

  @Test func theHourBetweenTheFingersStays() throws {
    var zoom = HourZoom(kept: try empty())
    #expect(zoom.hour == 48)
    // Ten o'clock, 100 down the page.
    zoom.begin(y: 100, scrolled: 380)
    #expect(zoom.pinching)
    let to = zoom.pinch(by: 1.5, tall: 600)
    #expect(zoom.hour == 72)
    #expect(to == 620)
    // From where it began, not from the last step.
    #expect(zoom.pinch(by: 1, tall: 600) == 380)
    #expect(zoom.hour == 48)
  }

  @Test func itEndsAtTheWholeDayAndAtItsMost() throws {
    var zoom = HourZoom(kept: try empty())
    zoom.begin(y: 300, scrolled: 500)
    #expect(zoom.pinch(by: 0.1, tall: 600) == 0)
    #expect(zoom.hour == 25)
    _ = zoom.pinch(by: 9, tall: 600)
    #expect(zoom.hour == 110)
    // Never past the day's end.
    zoom.end()
    zoom.begin(y: 0, scrolled: 110 * 24 - 600)
    #expect(zoom.pinch(by: 0.5, tall: 600) == 55 * 24 - 600)
  }

  @Test func itIsKeptOnThisDevice() throws {
    let kept = try empty()
    var zoom = HourZoom(kept: kept)
    zoom.begin(y: 0, scrolled: 0)
    _ = zoom.pinch(by: 2, tall: 600)
    zoom.end()
    zoom.keep(in: kept)
    #expect(!zoom.pinching)
    #expect(HourZoom(kept: kept).hour == 96)
  }
}
