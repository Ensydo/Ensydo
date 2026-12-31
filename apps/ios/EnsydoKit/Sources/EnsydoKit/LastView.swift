import Foundation

/// The view shown last, which the next start opens again (the web's `ensydo:view`, Android's
/// `LastView`), kept on this device in the web's words: a list's or an area's id, a view's name,
/// `filter:<id>`, or empty for the Inbox. Never a tag's: its name would sit there unsealed.
public enum LastView: Hashable, Sendable {
  /// The pages with a word of their own.
  public enum Page: String, CaseIterable, Sendable {
    case today, upcoming, routines = "habits", anytime, someday, assigned, notes, calendar
    case reminders, updates, activity, week, completed, drafts, archive, trash
  }
  case inbox, page(Page), list(String), filter(String)

  static let key = "lastView"

  /// Nil: nothing kept, or a word this version doesn't know.
  public init?(_ word: String?) {
    guard let word else { return nil }
    if word.isEmpty {
      self = .inbox
    } else if let page = Page(rawValue: word) {
      self = .page(page)
    } else if let id = Self.id(word, after: "filter:") {
      self = .filter(id)
    } else if UUID(uuidString: word) != nil {
      self = .list(word)
    } else {
      return nil
    }
  }

  public var word: String {
    switch self {
    case .inbox: ""
    case .page(let page): page.rawValue
    case .list(let id): id
    case .filter(let id): "filter:" + id
    }
  }

  private static func id(_ word: String, after start: String) -> String? {
    word.hasPrefix(start) && word.count > start.count ? String(word.dropFirst(start.count)) : nil
  }

  public static func kept(in kept: UserDefaults) -> LastView? { LastView(kept.string(forKey: key)) }
  public func keep(in kept: UserDefaults) { kept.set(word, forKey: Self.key) }
  /// Another profile starts at the app's own first page.
  public static func forget(in kept: UserDefaults) { kept.removeObject(forKey: key) }
}
