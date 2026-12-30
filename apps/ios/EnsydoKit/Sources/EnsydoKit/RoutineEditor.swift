import Foundation
import Observation

/// How often as the editor holds it (the core's `DraftOften`).
public enum DraftOften: Hashable, Sendable, Decodable {
  case times(per: String, count: Int, days: [Int]?)
  case every(n: Int, unit: String, fromDone: Bool)

  private enum Keys: String, CodingKey { case type, per, count, days, n, unit, from }
  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    if try c.decode(String.self, forKey: .type) == "times" {
      self = .times(
        per: try c.decode(String.self, forKey: .per), count: try c.decode(Int.self, forKey: .count),
        days: try c.decodeIfPresent([Int].self, forKey: .days))
    } else {
      self = .every(
        n: try c.decode(Int.self, forKey: .n), unit: try c.decode(String.self, forKey: .unit),
        fromDone: try c.decode(String.self, forKey: .from) == "done")
    }
  }
}

/// Where the plus was let go among the routines on screen (the kernel's `routine_place::Spot`,
/// which says what place that is).
public enum RoutineSpot: Hashable, Sendable {
  /// Right before or after a routine. `category`: shown among that one's routines, or with "" among
  /// those of none and Today's, which come from every list; nil: in a list, which it goes into too.
  case beside(String, before: Bool, category: String?)
  /// In a category shown without any.
  case into(category: String)

  var json: JSON {
    switch self {
    case .beside(let routine, let before, let category):
      var fields: [String: JSON] = ["routine": .string(routine), "before": .bool(before)]
      if let category { fields["category"] = .string(category) }
      return .object(fields)
    case .into(let category): return ["category": .string(category)]
    }
  }

  /// Before the `at`th of `ids`, or after the last one; nil with none.
  public init?(before at: Int, of ids: [String], category: String? = nil) {
    if ids.indices.contains(at) {
      self = .beside(ids[at], before: true, category: category)
    } else if let last = ids.last {
      self = .beside(last, before: false, category: category)
    } else {
      return nil
    }
  }

  /// Among Today's, let go before the `at`th: before which one it comes, and what place that is.
  /// The core shows the done ones last and a new one isn't done, so it's by the next open one, or
  /// after the last of them; with all done, before them.
  public static func today(before at: Int, of routines: [RoutineRow]) -> (at: Int, spot: RoutineSpot)? {
    let ids = routines.map(\.id)
    let open = routines.indices.filter { !routines[$0].done }
    guard let last = open.last else {
      return RoutineSpot(before: 0, of: ids, category: "").map { (0, $0) }
    }
    if let next = open.first(where: { $0 >= at }) {
      return (next, .beside(ids[next], before: true, category: ""))
    }
    return (last + 1, .beside(ids[last], before: false, category: ""))
  }
}

/// New routine and Edit routine: the core's editor (crates/ensydo-core/src/screens/routine_editor.rs),
/// which holds nothing itself: each change goes in with the draft and comes back as the next page.
@MainActor
@Observable
public final class RoutineEditor {
  public struct Page: Hashable, Sendable, Decodable {
    public struct Draft: Hashable, Sendable, Decodable {
      public struct Amount: Hashable, Sendable, Decodable {
        public let target: Int
        public let unit: String
        public let step: Int
      }
      public let id: String?
      public let icon: String?
      public let color: String?
      public let kind: RoutineKind
      public let often: DraftOften
      public let amount: Amount
      public let reminders: [String]
      /// The list a new one goes into, or the one it's in; nil: the user's own.
      public let list: String?
      public let mode: Mode?
    }
    public struct Preset: Hashable, Sendable, Decodable, Identifiable {
      public let id: String
      /// Nil: Custom….
      public let says: RoutineOften?
      public let on: Bool
    }
    public struct Custom: Hashable, Sendable, Decodable {
      public struct Day: Hashable, Sendable, Decodable, Identifiable {
        /// 0 is Sunday.
        public let day: Int
        public let on: Bool
        public var id: Int { day }
      }
      /// `times`, `every`, `days`.
      public let shapes: [String]
      public let shape: String
      public let atMost: Bool
      public let minCount: Int
      public let maxCount: Int
      public let minEvery: Int
      public let maxEvery: Int
      /// After it's done or on schedule can be chosen.
      public let from: Bool
      public let days: [Day]
    }
    public struct Amount: Hashable, Sendable, Decodable {
      public let max: Int
      public let units: [String]
      /// The unit is one of the user's own.
      public let own: Bool
      public let ownMax: Int
    }
    /// Whose check-ins count in a shared list.
    public enum Mode: String, Sendable, Decodable { case together, each }
    /// A list a new one can go into.
    public struct Place: Hashable, Sendable, Decodable, Identifiable {
      public let id: String
      public let name: String
      public let on: Bool
    }
    /// Who does a chore.
    public struct Who: Hashable, Sendable, Decodable {
      public enum Mode: String, Sendable, Decodable { case anyone, turns, one }
      public struct One: Hashable, Sendable, Decodable, Identifiable {
        public let person: RoutinePerson
        public let inTurns: Bool
        /// The last one in the turns stays.
        public let fixed: Bool
        /// The one who always does it.
        public let one: Bool
        public var id: String { person.id }
      }
      public let mode: Mode
      public let people: [One]
    }
    public struct Category: Hashable, Sendable, Decodable, Identifiable {
      public let id: String
      public let name: String
      public let on: Bool
    }
    public let draft: Draft
    public let creating: Bool
    /// How often is a limit (Avoid).
    public let limit: Bool
    public let often: RoutineOften
    public let presets: [Preset]
    public let custom: Bool
    public let panel: Custom
    public let showAmount: Bool
    public let once: Bool
    public let amount: Amount
    public let canAddReminder: Bool
    public let descriptionMax: Int
    public let showCategory: Bool
    public let categories: [Category]
    public let showList: Bool
    public let lists: [Place]
    /// It goes into a list, and that one has others in it.
    public let inList: Bool
    public let shared: Bool
    public let showMode: Bool
    public let showWho: Bool
    public let who: Who
  }

  /// What the user did (the core's `routine_editor::Change`).
  public enum Change: Hashable, Sendable {
    case kind(RoutineKind)
    case preset(String), shape(String), per(String), unit(String), amountUnit(String)
    case count(Int), every(Int), day(Int), target(Int), step(Int)
    case from(done: Bool)
    case icon(ListIcon?)
    case color(String?), category(String?)
    case addReminder(String), removeReminder(String)
    /// Nil: only the user's.
    case list(String?)
    case mode(Page.Mode)
    case who(Page.Who.Mode), turn(String, on: Bool), one(String)

    var json: JSON {
      func one(_ change: String, _ field: String, _ value: JSON) -> JSON {
        .object(["change": .string(change), field: value])
      }
      return switch self {
      case .kind(let kind): one("kind", "kind", .string(kind.rawValue))
      case .preset(let id): one("preset", "id", .string(id))
      case .shape(let shape): one("shape", "shape", .string(shape))
      case .per(let per): one("per", "per", .string(per))
      case .unit(let unit): one("unit", "unit", .string(unit))
      case .amountUnit(let unit): one("amountUnit", "unit", .string(unit))
      case .count(let n): one("count", "count", .int(Int64(n)))
      case .every(let n): one("every", "n", .int(Int64(n)))
      case .day(let day): one("day", "day", .int(Int64(day)))
      case .target(let n): one("target", "target", .int(Int64(n)))
      case .step(let n): one("step", "step", .int(Int64(n)))
      case .from(let done): one("from", "from", done ? "done" : "schedule")
      case .icon(.lucide(let name)): one("lucide", "name", .string(name))
      case .icon(.emoji(let emoji)): one("emoji", "emoji", .string(emoji))
      case .icon(nil): ["change": "noIcon"]
      case .color(let color): one("color", "color", JSON(color))
      case .category(let id): one("category", "category", JSON(id))
      case .addReminder(let time): one("addReminder", "time", .string(time))
      case .removeReminder(let time): one("removeReminder", "time", .string(time))
      case .list(let id): one("list", "list", JSON(id))
      case .mode(let mode): one("mode", "mode", .string(mode.rawValue))
      case .who(let mode): one("who", "mode", .string(mode.rawValue))
      case .turn(let person, let on):
        ["change": "turn", "person": .string(person), "on": .bool(on)]
      case .one(let person): one("one", "person", .string(person))
      }
    }
  }

  public private(set) var page: Page?
  /// As typed: the draft gets them when it's read or saved.
  public var name = ""
  public var details = ""
  /// The routine edited is gone, or isn't the user's to change.
  public private(set) var missing = false

  @ObservationIgnored private var draft: JSON = .null
  /// The draft it started with.
  @ObservationIgnored private var first: JSON = .null
  @ObservationIgnored private let session: Session

  public init(_ session: Session) { self.session = session }

  /// A new routine (in `list`, or where the plus was let go), or `id`'s.
  public func start(_ id: String? = nil, list: String? = nil, spot: RoutineSpot? = nil) {
    guard page == nil else { return }
    show([
      "op": "start", "id": JSON(id), "now": session.now, "list": JSON(list),
      "spot": spot?.json ?? .null,
    ])
    name = draft["name"]?.string ?? ""
    details = draft["description"]?.string ?? ""
    first = typed
    missing = page == nil
  }

  public func change(_ change: Change) {
    guard page != nil else { return }
    show(["op": "change", "draft": typed, "change": change.json])
  }

  /// Until it's cancelled, in a `.task(id:)` of the draft's list: who can take part and who does
  /// it show once the list's people are known.
  public func people(of list: String?) async {
    guard let list else { return }
    let screen = ScreenModel<Members>(.page(.members(list)), session.hub)
    screen.onModel = { [weak self] _ in
      guard let self, page?.draft.list == list else { return }
      show(["op": "show", "draft": typed])
    }
    await screen.run()
  }

  /// Something's different from when it opened.
  public var changed: Bool { page != nil && typed != first }
  public var canSave: Bool { page != nil && !name.allSatisfy(\.isWhitespace) }

  /// Its id once it's written; nil when that failed (the session's `problem`).
  @discardableResult
  public func save() async -> String? { canSave ? await session.saveRoutine(typed) : nil }

  private var typed: JSON {
    guard case .object(var fields) = draft else { return draft }
    fields["name"] = .string(name)
    fields["description"] = .string(details)
    return .object(fields)
  }

  private func show(_ input: JSON) {
    guard let text = session.routineEditor(input), let read = try? JSON(text: text),
      let next = try? JSONDecoder().decode(Page.self, from: Data(text.utf8)),
      let draft = read["draft"]
    else { return }
    page = next
    self.draft = draft
  }
}
