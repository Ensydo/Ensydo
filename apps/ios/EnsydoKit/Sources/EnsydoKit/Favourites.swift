import Foundation
import Observation

/// What a place in Browse opens (the core's `Choice`, screens/bar.rs).
public struct Choice: Hashable, Sendable, Decodable, Identifiable {
  public enum Kind: String, Sendable, Decodable { case inbox, view, tool, search, filter, list, area }
  /// As it's stored: a list's or an area's id, a view's name, `filter:<id>`.
  public let value: String
  public let kind: Kind
  /// A list's, an area's or a filter's; the app has the words for the others.
  public let name: String?
  public let icon: ListIcon?
  public let color: String?
  public var id: String { value }
}

/// Browse's favourites and what can be one (the core's `bar` screen, of which iOS has no more: its
/// tab bar is iOS' own).
public struct FavouritesPage: Hashable, Sendable, Decodable {
  public struct Row: Hashable, Sendable, Decodable {
    /// None: a heading.
    public let choice: Choice?
    public let group: String
    /// 1: a list under its area.
    public let depth: Int
    public let favourite: Bool
  }
  public let favourites: [Choice]
  public let choices: [Row]
}

/// The user's favourite places in Browse, on this device only.
@MainActor @Observable
public final class Favourites {
  /// How many Browse shows (the core's `FAVOURITES`).
  public static let most = 5

  /// As they're kept, also those that open nothing now (an archived list): they keep their place.
  public private(set) var stored: [String]
  /// Those there are, in their order; nil until the core has said.
  public private(set) var shown: [Choice]?
  /// What can be one.
  public private(set) var places: [FavouritesPage.Row] = []
  @ObservationIgnored private var hidden: Set<String> = []
  @ObservationIgnored private let kept: UserDefaults
  private static let key = "browse favourites"

  public init(kept: UserDefaults = .standard) {
    self.kept = kept
    stored = kept.stringArray(forKey: Self.key) ?? []
  }

  public var full: Bool { stored.filter { !hidden.contains($0) }.count >= Self.most }
  public func has(_ value: String) -> Bool { stored.contains(value) }

  /// Reads them for as long as it runs: in a `.task(id:)` of `stored`.
  public func run(_ hub: ScreenHub) async {
    let asked = stored
    let screen = ScreenModel<FavouritesPage>(.favourites(asked), hub)
    screen.onModel = { [weak self] page in
      guard let self else { return }
      hidden = Set(asked).subtracting(page.favourites.map(\.value))
      shown = page.favourites
      places = page.choices.filter { $0.favourite && $0.choice != nil }
    }
    await screen.run()
  }

  /// `value` where `was` is, or at the end; the two swap when it's one already. Nil takes `was`
  /// out. With as many as fit, one more changes nothing.
  public func set(_ was: String?, to value: String?) {
    guard was != value else { return }
    if let was, let value {
      stored = stored.map { $0 == was ? value : $0 == value ? was : $0 }
    } else if let was {
      stored.removeAll { $0 == was }
    } else if let value, !has(value), !full {
      stored.append(value)
    }
    kept.set(stored, forKey: Self.key)
  }
}
