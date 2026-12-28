import Foundation
import Testing

@testable import EnsydoKit

// @feature:settings.formats
@Test func aDayInNumbersFollowsTheSetting() throws {
  let zone = try #require(TimeZone(identifier: "Europe/Berlin"))
  // 23:30 UTC on the 4th: the 5th in Berlin.
  let day = try Date("2026-03-04T23:30:00Z", strategy: .iso8601)
  func said(_ order: String, _ locale: String = "en_US") -> String {
    dayInNumbers(day, order, locale: Locale(identifier: locale), zone: zone)
  }
  #expect(said("dmy") == "05.03.2026")
  #expect(said("mdy", "de_DE") == "03/05/2026")
  #expect(said("ymd") == "2026-03-05")
  #expect(said("auto") == "3/5/2026")
  #expect(said("auto", "de_DE") == "5.3.2026")
}
