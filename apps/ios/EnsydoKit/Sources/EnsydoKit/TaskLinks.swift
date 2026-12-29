import Foundation

/// A task that a task's title, notes or comments link to, as the core finds them.
public struct LinkedTask: Hashable, Sendable, Decodable {
  /// What the link ends in.
  public let code: String
  public let title: String
  /// Done, or in the trash.
  public let done: Bool
}

/// What a link to this account's own server leads to in the app.
public enum LinkTarget: Hashable, Sendable {
  case task(String)
  case list(String)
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

  /// The task a bare link to it is read as: one whose words are only its address or its code.
  public func task(_ url: URL, words: String, in tasks: [LinkedTask]) -> LinkedTask? {
    guard let (kind, code) = parts(url), kind == "t",
      let task = tasks.first(where: { $0.code == code }), !task.title.isEmpty,
      Self.bare(words) == Self.bare(url.absoluteString)
        || words.trimmingCharacters(in: .whitespacesAndNewlines) == code
    else { return nil }
    return task
  }

  private static func bare(_ text: String) -> Substring {
    var text = text.trimmingCharacters(in: .whitespacesAndNewlines)[...]
    for scheme in ["https://", "http://"] where text.lowercased().hasPrefix(scheme) {
      text = text.dropFirst(scheme.count)
      break
    }
    return text.hasSuffix("/") ? text.dropLast() : text
  }
}

extension Session {
  public var ownLinks: OwnLinks { OwnLinks(server) }

  /// Where a link of `ownLinks` leads; nil when this device doesn't have it.
  public func target(of url: URL) async -> LinkTarget? {
    struct Place: Decodable {
      let view: String?
      let id: String?
      let task: String?
    }
    guard let text = await linkText(url),
      let place = try? JSONDecoder().decode(Place.self, from: Data(text.utf8))
    else { return nil }
    if let task = place.task { return .task(task) }
    guard place.view == "list" || place.view == "inbox" else { return nil }
    return place.id.map(LinkTarget.list)
  }
}
