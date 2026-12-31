import Foundation

/// A task that a task's title, notes or comments link to, as the core finds them.
public struct LinkedTask: Hashable, Sendable, Decodable {
  /// What the link ends in.
  public let code: String
  public let title: String
  /// Done, or in the trash.
  public let done: Bool
}

/// Where a link to a view or a task leads in the app, as the core reads it (`link.rs`).
// @feature:views.url-links
public struct LinkTarget: Hashable, Sendable {
  public enum View: Hashable, Sendable {
    case inbox, page(LastView.Page), list(String), filter(String), tag(String)
    /// Settings, at this section; empty: at its first page.
    case settings(String)
    /// The routine whose reminder it was.
    case routine(String)
  }
  /// Nil: the task alone, or a view this app has no page for.
  public let view: View?
  /// The task open in the view.
  public let task: String?
  /// The code of the task's comment it points to.
  public let comment: String?

  public init(_ view: View?, task: String? = nil, comment: String? = nil) {
    self.view = view
    self.task = task
    self.comment = comment
  }
}

/// What the core says to a link.
public enum LinkAnswer: Hashable, Sendable {
  case leads(LinkTarget)
  /// To a task or list this device doesn't have.
  case unknown
  /// Not to a view or task of the app.
  case elsewhere
  /// The records weren't read in time: it can be asked again.
  case late
}

/// Which links are to the account's own tasks and lists. Without an account there are none.
// @feature:tasks.task-links
public struct OwnLinks: Hashable, Sendable {
  private let server: URL?

  public init(_ server: URL?) { self.server = server }

  /// The kind (`t` or `l`) and the code, of a link to a task or list on this server.
  private func parts(_ url: URL) -> (kind: String, code: String)? {
    guard let server, let scheme = url.scheme?.lowercased(), scheme == server.scheme?.lowercased(),
      let host = url.host()?.lowercased(), host == server.host()?.lowercased(),
      Self.port(url) == Self.port(server)
    else { return nil }
    let path = url.path(percentEncoded: true).split(separator: "/")
    guard path.count >= 2, let code = path.last, path[path.count - 2] == "t" || path[path.count - 2] == "l",
      code.utf8.allSatisfy({ (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) })
    else { return nil }
    return (String(path[path.count - 2]), String(code))
  }

  private static func port(_ url: URL) -> Int? {
    url.port ?? (url.scheme?.lowercased() == "https" ? 443 : 80)
  }

  public func has(_ url: URL) -> Bool { parts(url) != nil }
}

extension Session {
  public var ownLinks: OwnLinks { OwnLinks(server) }

  /// Where a link leads. After a cold start it waits for the core to have read the records.
  public func target(of url: URL) async -> LinkAnswer {
    for _ in 0..<200 {
      guard let text = await linkText(url),
        let place = try? JSONDecoder().decode(LinkPlace.self, from: Data(text.utf8))
      else { return .elsewhere }
      if place.loading != true { return place.answer }
      try? await Task.sleep(for: .milliseconds(50))
      if Task.isCancelled { return .late }
    }
    return .late
  }

  /// A list a link leads to that Browse doesn't show: an archived one. Nil: it's gone.
  public func hiddenList(_ id: String) async -> Browse.Place? {
    guard let list = await hub.once(.list(id), as: ListScreen.self).model else { return nil }
    return Browse.Place(id: list.id, name: list.name, icon: list.icon, color: list.color)
  }

  /// Says that a link leads to nothing this device has.
  public func sayLinkUnknown() { say(Undoable(kind: "linkUnknown")) }
}

struct LinkPlace: Decodable {
  let view: String?
  let id: String?
  let tag: String?
  let section: String?
  let task: String?
  let comment: String?
  let unknown: Bool?
  let loading: Bool?

  /// Sections that are part of others now, for old links (the web's `section-ids.ts`).
  private static let moved = [
    "devices": "privacy", "security": "privacy", "apps": "about", "gestures": "appearance",
    "export": "data", "backup": "data",
  ]

  var answer: LinkAnswer {
    if unknown == true { return .unknown }
    guard shown != nil || task != nil else { return .elsewhere }
    return .leads(LinkTarget(shown, task: task, comment: task == nil ? nil : comment))
  }

  private var shown: LinkTarget.View? {
    switch view {
    case "inbox": .inbox
    case "list": id.map { .list($0) }
    case "filter": id.map { .filter($0) }
    case "tag": tag.map { .tag($0) }
    case "settings": .settings(section.map { Self.moved[$0] ?? $0 } ?? "")
    case "habits": id.map { .routine($0) } ?? .page(.routines)
    default: view.flatMap(LastView.Page.init).map { .page($0) }
    }
  }
}
