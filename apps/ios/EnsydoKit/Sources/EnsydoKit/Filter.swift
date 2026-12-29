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
  /// By the person's id, or `none` for nobody.
  public private(set) var people: [String: FilterPick] = [:]
  /// Of `task`, `note` and `habit`.
  public private(set) var hidden: Set<String> = []
  /// Tasks added under it, which show though they don't match.
  var added: Set<String> = []
  /// What's typed: every word has to match.
  public private(set) var query = ""

  public init() {}

  /// It leaves tasks out.
  public var on: Bool { chosen || !query.allSatisfy(\.isWhitespace) }
  /// Anything but words.
  public var chosen: Bool { !tags.isEmpty || !people.isEmpty || !hidden.isEmpty }

  public mutating func find(_ words: String) {
    query = words
    added = []
  }

  /// A tap on a tag: only it, all but it, neither.
  public mutating func tap(_ tag: String) {
    tags[tag] = FilterPick.next(tags[tag])
    added = []
  }

  /// The same on a person.
  public mutating func tap(person id: String) {
    people[id] = FilterPick.next(people[id])
    added = []
  }

  /// Hides a kind, or shows it again.
  public mutating func toggle(kind: String) {
    hidden.formSymmetricDifference([kind])
    added = []
  }

  /// Only that kind of the page's `kinds`; once more, all of them.
  public mutating func focus(kind: String, of kinds: [String]) {
    hidden = isOnly(kind, of: kinds) ? [] : Set(kinds).subtracting([kind])
    added = []
  }
  public func isOnly(_ kind: String, of kinds: [String]) -> Bool {
    !hidden.contains(kind) && kinds.allSatisfy { $0 == kind || hidden.contains($0) }
  }

  public mutating func clearTags() {
    tags = [:]
    added = []
  }
  public mutating func clearPeople() {
    people = [:]
    added = []
  }

  /// Nothing chosen any more; what's typed stays.
  public mutating func clear() {
    (tags, people, hidden, added) = ([:], [:], [], [])
  }

  /// A task added on the page: with a filter on it stays in sight.
  public mutating func keep(_ id: String) { if on { added.insert(id) } }

  /// As the core writes it: nothing for no choice.
  var json: JSON? {
    guard on else { return nil }
    var filter: [String: JSON] = [:]
    if !tags.isEmpty { filter["tags"] = .object(tags.mapValues { .string($0.rawValue) }) }
    if !people.isEmpty {
      filter["assignees"] = .object(people.mapValues { .string($0.rawValue) })
    }
    if !hidden.isEmpty { filter["hiddenKinds"] = .array(hidden.sorted().map(JSON.string)) }
    if !query.isEmpty { filter["query"] = .string(query) }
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
  public struct Person: Hashable, Sendable, Decodable, Identifiable {
    public let id: String
    public let me: Bool
    public let nobody: Bool
    /// Empty when they share none.
    public let name: String
    public let avatar: Avatar?
    public let pick: FilterPick?
  }
  public struct Kind: Hashable, Sendable, Decodable, Identifiable {
    /// `task`, `note` or `habit`.
    public let kind: String
    public let count: Int
    public let hidden: Bool
    public var id: String { kind }
  }
  /// What the kinds' chip says once one is hidden.
  public enum Kinds: Hashable, Sendable, Decodable {
    case only(String)
    case nothing
    case not([String])

    private enum CodingKeys: CodingKey { case kind, shown, hidden }
    public init(from decoder: any Decoder) throws {
      let it = try decoder.container(keyedBy: CodingKeys.self)
      self =
        switch try it.decode(String.self, forKey: .kind) {
        case "only": .only(try it.decode(String.self, forKey: .shown))
        case "nothing": .nothing
        default: .not(try it.decode([String].self, forKey: .hidden))
        }
    }
  }
  struct Chip: Hashable, Sendable, Decodable {
    let first: Int
    let more: Int
  }
  /// None: the page's tasks have no tags.
  public let tags: [Tag]
  let tagsChip: Chip?
  /// None: nobody else can have its tasks.
  public let assignees: [Person]
  let assigneesChip: Chip?
  /// None: they're all of one kind.
  public let kinds: [Kind]
  public let kindsChip: Kinds?

  /// There's something to choose from.
  public var any: Bool { !tags.isEmpty || !assignees.isEmpty || !kinds.isEmpty }

  /// The first tag chosen, and how many more are.
  public var chosen: (tag: Tag, more: Int)? {
    tagsChip.flatMap { tags.indices.contains($0.first) ? (tags[$0.first], $0.more) : nil }
  }
  /// The first person chosen, and how many more are.
  public var person: (person: Person, more: Int)? {
    assigneesChip.flatMap {
      assignees.indices.contains($0.first) ? (assignees[$0.first], $0.more) : nil
    }
  }
}
