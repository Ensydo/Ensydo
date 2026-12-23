import Foundation

/// A filter's choice of one option: its tasks only, or all but theirs (the core's `FilterPick`).
public enum FilterPick: String, Hashable, Sendable, Decodable {
  case only = "in"
  case without = "out"

  /// What a tap on an option makes of its choice.
  static func next(_ pick: FilterPick?) -> FilterPick? {
    switch pick {
    case nil: .only
    case .only: .without
    case .without: nil
    }
  }
}

/// What a page's filter has chosen (the core's `ListFilter`). While the page is open; not kept.
public struct ListFilter: Hashable, Sendable {
  public private(set) var tags: [String: FilterPick] = [:]
  /// Tasks added under it, which show though they don't match.
  var added: Set<String> = []

  public init() {}

  /// A tap on a tag: only it, all but it, neither.
  public mutating func tap(_ tag: String) {
    tags[tag] = FilterPick.next(tags[tag])
    added = []
  }

  public mutating func clear() { self = .init() }

  /// A task added on the page: with a filter on it stays in sight.
  public mutating func keep(_ id: String) { if !tags.isEmpty { added.insert(id) } }

  /// As the core writes it: nothing for no choice.
  var json: JSON? {
    guard !tags.isEmpty else { return nil }
    var filter: [String: JSON] = ["tags": .object(tags.mapValues { .string($0.rawValue) })]
    if !added.isEmpty { filter["added"] = .array(added.sorted().map(JSON.string)) }
    return .object(filter)
  }
}

/// What a page's filter offers and says (the core's `ListFilters`, the part this app has).
public struct ListFilters: Hashable, Sendable, Decodable {
  public struct Tag: Hashable, Sendable, Decodable, Identifiable {
    public let tag: String
    public let color: String
    /// How many of the page's tasks have it.
    public let count: Int
    public let pick: FilterPick?
    public var id: String { tag }
  }
  struct Chip: Hashable, Sendable, Decodable {
    let first: Int
    let more: Int
  }
  /// None: the page's tasks have no tags.
  public let tags: [Tag]
  let tagsChip: Chip?

  /// The first tag chosen, and how many more are.
  public var chosen: (tag: Tag, more: Int)? {
    tagsChip.flatMap { tags.indices.contains($0.first) ? (tags[$0.first], $0.more) : nil }
  }
}
