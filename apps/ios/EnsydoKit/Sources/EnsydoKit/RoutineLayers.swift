import Foundation

/// Which routines the Routines page shows (screens/routine_layers.rs): the kinds, the user's
/// categories and the places they're in, each shown until it's hidden, or alone while it's soloed.
/// What a tap changes comes with it: what's hidden is synced, the rest is this device's.
public struct RoutineLayers: Hashable, Sendable, Decodable {
  public struct Act: Hashable, Sendable, Decodable {
    /// Of the soloed rows: `clear` first (`place`, `cat`, `kind` or `all`), then `remove`, then `add`.
    struct Solo: Hashable, Sendable, Decodable {
      let clear: String?
      let add: [String]?
      let remove: [String]?
    }
    /// Of the kinds switched off: `set` them all, else without `remove` and with `add`.
    struct Kinds: Hashable, Sendable, Decodable {
      let set: [String]?
      let add: [String]?
      let remove: [String]?
    }
    let hidden: CalendarLayers.Changes
    let solo: Solo?
    let kindsHidden: Kinds?
  }
  public enum Mark: Hashable, Sendable, Decodable {
    case kind(RoutineKind)
    case category
    case noCategory
    case sharedWithMe
    case mine
    /// `legacy`: a plain list heads the group. "Shared with you" has no icon.
    case area(ListIcon?, color: String?, shared: Bool, legacy: Bool)
    case list(ListIcon, color: String?)
    /// The lists made for a routine.
    case people
    /// One of a newer core.
    case other

    private enum Keys: String, CodingKey { case mark, kind, icon, color, shared, legacy }
    public init(from decoder: any Decoder) throws {
      let c = try decoder.container(keyedBy: Keys.self)
      switch try c.decode(String.self, forKey: .mark) {
      case "kind":
        self =
          RoutineKind(rawValue: try c.decode(String.self, forKey: .kind)).map(Self.kind) ?? .other
      case "category": self = .category
      case "noCategory": self = .noCategory
      case "sharedWithMe": self = .sharedWithMe
      case "mine": self = .mine
      case "area":
        self = .area(
          try c.decodeIfPresent(ListIcon.self, forKey: .icon),
          color: try c.decodeIfPresent(String.self, forKey: .color),
          shared: try c.decode(Bool.self, forKey: .shared),
          legacy: try c.decodeIfPresent(Bool.self, forKey: .legacy) ?? false)
      case "list":
        self = .list(
          try c.decode(ListIcon.self, forKey: .icon),
          color: try c.decodeIfPresent(String.self, forKey: .color))
      case "people": self = .people
      default: self = .other
      }
    }
  }
  public struct Row: Hashable, Sendable, Decodable, Identifiable {
    public let key: String
    /// Nil: the app words it from its mark; empty: untitled.
    public let name: String?
    public let mark: Mark
    public let shown: Bool
    public let soloed: Bool
    /// An area's, over its lists.
    public let heading: Bool
    /// Under an area's heading, `under`, which folds it away.
    public let nested: Bool
    public let under: String?
    let show: Act
    let hide: Act
    /// It shows, the rest of its group doesn't; nil for an area.
    public let only: Act?
    let solo: Act
    let unsolo: Act
    public var id: String { key }
    /// What a tap on it changes, and one on its solo button.
    public var toggle: Act { shown ? hide : show }
    public var soloing: Act { soloed ? unsolo : solo }
  }
  public let todayOnly: Bool
  public let kinds: [Row]
  public let categories: [Row]
  public let lists: [Row]
  /// Headings over the categories and the lists.
  public let titled: Bool
  /// How many rows are off.
  public let hidden: Int
  public let showAll: Act
  public let hideAll: Act
}

/// What this device alone shows of the routines: only the soloed rows, not these kinds, only
/// what's relevant today.
public struct RoutineSwitches: Hashable, Sendable, Codable {
  public private(set) var solo: [String] = []
  public private(set) var kindsHidden: [String] = []
  public var todayOnly = false
  /// The areas folded away in the sheet, which the page doesn't ask about.
  public var folded: Set<String> = []

  public init() {}

  /// As it was kept; nothing chosen where that can't be read.
  public init(stored: Data) {
    self = (try? JSONDecoder().decode(Self.self, from: stored)) ?? .init()
  }
  public var stored: Data { (try? JSONEncoder().encode(self)) ?? Data() }

  /// Its part of what a tap changes.
  public mutating func apply(_ act: RoutineLayers.Act) {
    if let change = act.solo {
      solo.removeAll { key in
        switch change.clear {
        case "all": true
        case "kind": key.hasPrefix("kind:")
        case "cat": key.hasPrefix("cat:")
        case "place": !key.hasPrefix("kind:") && !key.hasPrefix("cat:")
        default: false
        }
      }
      solo = Self.changed(solo, change.remove, change.add)
    }
    if let change = act.kindsHidden {
      kindsHidden = Self.changed(change.set ?? kindsHidden, change.remove, change.add)
    }
  }

  /// Every category again, were only some shown.
  public mutating func showCategories() { solo.removeAll { $0.hasPrefix("cat:") } }

  private static func changed(_ keys: [String], _ remove: [String]?, _ add: [String]?) -> [String] {
    let left = keys.filter { remove?.contains($0) != true }
    return left + (add ?? []).filter { !left.contains($0) }
  }

  /// Its part of the page's key: nothing for what's not so, as the core writes it.
  var look: [String: JSON] {
    var look: [String: JSON] = [:]
    if !solo.isEmpty { look["solo"] = .array(solo.map(JSON.string)) }
    if !kindsHidden.isEmpty { look["kindsHidden"] = .array(kindsHidden.map(JSON.string)) }
    if todayOnly { look["todayOnly"] = true }
    return look
  }
}

extension Session {
  /// A row's tap, show only this, show all or hide all: `switches` keeps this device's part.
  // @feature:habits.sidebar
  public func changeRoutines(_ act: RoutineLayers.Act, _ switches: inout RoutineSwitches) {
    switches.apply(act)
    guard !act.hidden.show.isEmpty || !act.hidden.hide.isEmpty else { return }
    send(
      "routine", "shown",
      ["changes": [
        "show": .array(act.hidden.show.map { .string($0) }),
        "hide": .array(act.hidden.hide.map { .string($0) }),
      ]])
  }
}
