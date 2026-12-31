import Foundation

/// A list's icon: a Lucide icon's name or an emoji.
public enum ListIcon: Hashable, Sendable, Codable {
  case lucide(String)
  case emoji(String)

  /// A list's without one of its own.
  public static let usual = ListIcon.lucide("list")

  /// Out of how it's stored; nil: neither of the two.
  public init?(stored: String) {
    if stored.hasPrefix("lucide:") {
      self = .lucide(String(stored.dropFirst(7)))
    } else if stored.hasPrefix("emoji:") {
      self = .emoji(String(stored.dropFirst(6)))
    } else {
      return nil
    }
  }

  /// As it's stored.
  public var stored: String {
    switch self {
    case .lucide(let name): "lucide:\(name)"
    case .emoji(let emoji): "emoji:\(emoji)"
    }
  }

  private enum Keys: String, CodingKey { case kind, name, emoji }
  public init(from decoder: any Decoder) throws {
    let c = try decoder.container(keyedBy: Keys.self)
    if try c.decode(String.self, forKey: .kind) == "emoji" {
      self = .emoji(try c.decode(String.self, forKey: .emoji))
    } else {
      self = .lucide(try c.decode(String.self, forKey: .name))
    }
  }
  public func encode(to encoder: any Encoder) throws {
    var c = encoder.container(keyedBy: Keys.self)
    switch self {
    case .lucide(let name):
      try c.encode("lucide", forKey: .kind)
      try c.encode(name, forKey: .name)
    case .emoji(let emoji):
      try c.encode("emoji", forKey: .kind)
      try c.encode(emoji, forKey: .emoji)
    }
  }
}
