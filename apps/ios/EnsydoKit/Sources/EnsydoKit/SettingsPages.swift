import Foundation
import Observation

/// Settings' words in the app's language: the core searches in them.
public struct SettingsWords: Hashable, Sendable {
  public struct Page: Hashable, Sendable {
    public let name: String
    public let about: String
    public init(name: String, about: String) {
      self.name = name
      self.about = about
    }
  }
  /// A setting's name, by the core's name for it. One left out isn't found.
  public let settings: [String: String]
  /// By the pages' ids.
  public let pages: [String: Page]
  public init(settings: [String: String], pages: [String: Page]) {
    self.settings = settings
    self.pages = pages
  }
}

/// What a search of Settings found, the settings before the pages.
public struct SettingsHits: Hashable, Sendable, Decodable {
  public struct Hit: Hashable, Sendable, Decodable {
    /// The page it's on.
    public let section: String
    public let title: String
    /// A setting, not a page.
    public let setting: Bool
  }
  public let query: String
  public let hits: [Hit]
}

/// Settings' search: a screen for each text typed, as `Finder`'s.
@MainActor
@Observable
public final class SettingsFinder {
  public private(set) var found: SettingsHits?
  @ObservationIgnored private let hub: ScreenHub

  public init(_ hub: ScreenHub) { self.hub = hub }

  /// Until it's cancelled: in a `.task(id:)` of the text.
  public func run(_ query: String, _ words: SettingsWords) async {
    guard !query.allSatisfy(\.isWhitespace) else { return found = nil }
    let screen = ScreenModel<SettingsHits>(.settingsSearch(query, words), hub)
    screen.onModel = { [weak self] in self?.found = $0 }
    await screen.run()
  }
}

extension Settings.Prefs {
  /// Every half hour a planned day can begin or end at, `00:00` to `24:00`.
  public static let planTimes = (0...48).map { half in
    let (hour, rest) = (half / 2, half % 2 * 3)
    return "\(hour < 10 ? "0" : "")\(hour):\(rest)0"
  }

  /// The hours with one day's changed, as the settings keep them. Nil: not on that day.
  public func planned(_ day: Int, _ hours: Settings.PlanDay?) -> JSON {
    .array(
      planHours.enumerated().map { index, was in
        (index == day ? hours : was).map { ["from": .string($0.from), "to": .string($0.to)] }
          ?? .null
      })
  }
}

/// Something of the user's own profile.
public enum ProfileChange: Hashable, Sendable {
  /// Empty: none.
  case name(String)
  /// Empty: from the name.
  case letters(String)
  /// Nil: the profile's own.
  case color(String?)
  /// A `data:` URL; nil: the letters.
  case picture(String?)

  /// How long a picture can be as a `data:` URL.
  public static let longestPicture = 90_000

  var field: (String, JSON) {
    switch self {
    case .name(let name): ("name", Self.filled(name))
    case .letters(let letters): ("initials", Self.filled(letters.uppercased()))
    case .color(let color): ("color", JSON(color))
    case .picture(let picture): ("avatar", JSON(picture))
    }
  }

  private static func filled(_ text: String) -> JSON {
    let clean = text.trimmingCharacters(in: .whitespacesAndNewlines)
    return clean.isEmpty ? .null : .string(clean)
  }
}

extension Session {
  public func editProfile(_ changes: ProfileChange...) {
    send(
      "sharing", "updateProfile",
      ["changes": .object(Dictionary(changes.map(\.field)) { $1 })])
  }
}
