import Foundation
import Observation

/// What a place of the tab bar opens. Browse is always the last one.
public enum MainTab: Hashable, Sendable {
  case inbox, today, upcoming, routines, browse
  /// Any other view, a list, an area or a filter, as it's stored (`Choice.value`).
  case other(String)

  public init(value: String) {
    self =
      switch value {
      case "inbox": .inbox
      case "today": .today
      case "upcoming": .upcoming
      case "habits": .routines
      default: .other(value)
      }
  }

  /// As it's stored; nil: Browse, which isn't chosen.
  public var value: String? {
    switch self {
    case .inbox: "inbox"
    case .today: "today"
    case .upcoming: "upcoming"
    case .routines: "habits"
    case .browse: nil
    case .other(let value): value
    }
  }

  /// The place a view has when it's in the bar.
  public init(_ view: LastView) { self.init(value: view == .inbox ? "inbox" : view.word) }

  /// What the next start opens for it; nil: Browse and Search, which leave the last one.
  public var view: LastView? {
    self == .inbox ? .inbox : value.flatMap { LastView($0) }
  }
}

/// What the bar's four places open (the core's `bar` screen).
public struct BarPage: Hashable, Sendable, Decodable {
  public struct Heading: Hashable, Sendable, Decodable {
    /// None: Personal, or Shared with you.
    public let name: String?
    public let shared: Bool
  }
  public struct Row: Hashable, Sendable, Decodable {
    public let choice: Choice?
    public let heading: Heading?
    public let group: String
  }
  public let places: [Choice]
  public let choices: [Row]

  /// What can be chosen, in groups; an area's lists are under its heading.
  public struct Group: Hashable, Sendable {
    public let heading: Heading?
    public var choices: [Choice]
  }
  public var groups: [Group] {
    var made: [Group] = []
    var last: String?
    for row in choices {
      if row.heading != nil || row.group != last { made.append(.init(heading: row.heading, choices: [])) }
      last = row.group
      if let choice = row.choice { made[made.count - 1].choices.append(choice) }
    }
    return made.filter { !$0.choices.isEmpty }
  }
}

/// The tab bar's four places before Browse, chosen on this device and for it only.
@MainActor @Observable
public final class BarPlaces {
  /// The core's own four have Search in the third place: it's in every page's bar on iOS.
  public static let usual = ["inbox", "today", "upcoming", "habits"]

  public private(set) var stored: [String]
  /// The four as they are now, one that's gone replaced; nil until the core has said.
  public private(set) var page: BarPage?
  @ObservationIgnored private let kept: UserDefaults
  private static let key = "bar places"

  public init(kept: UserDefaults = .standard) {
    self.kept = kept
    let had = kept.stringArray(forKey: Self.key) ?? []
    stored = Set(had).count == Self.usual.count ? had : Self.usual
  }

  /// The four, in the bar's order: as they're kept until the core has looked at them.
  public var values: [String] {
    guard let page, page.places.count == stored.count else { return stored }
    return page.places.map(\.value)
  }
  public var tabs: [MainTab] { values.map(MainTab.init(value:)) }
  public func has(_ tab: MainTab) -> Bool { tab == .browse || tabs.contains(tab) }
  public func choice(_ tab: MainTab) -> Choice? { page?.places.first { $0.value == tab.value } }

  /// Reads them for as long as it runs: in a `.task(id:)` of `stored`.
  public func run(_ hub: ScreenHub) async {
    let screen = ScreenModel<BarPage>(.bar(stored), hub)
    screen.onModel = { [weak self] in self?.page = $0 }
    await screen.run()
  }

  /// Place `at` opens `value` from now on; the two swap when another place has it already.
  public func set(_ at: Int, to value: String) {
    var now = values
    guard now.indices.contains(at), now[at] != value else { return }
    if let other = now.firstIndex(of: value) { now[other] = now[at] }
    now[at] = value
    // At once: the core's answer for the new four comes a moment later.
    if let had = page {
      let known = had.places + had.choices.compactMap(\.choice)
      let places = now.compactMap { value in known.first { $0.value == value } }
      page = places.count == now.count ? BarPage(places: places, choices: had.choices) : nil
    }
    stored = now
    kept.set(now, forKey: Self.key)
  }
}
