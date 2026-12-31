import EnsydoCore

/// What Search can do besides finding: the core's `commands` screen with no task open, for a card
/// covers Search here. The app words them.
public struct SearchCommands: Decodable, Equatable, Sendable {
  public enum Command: Hashable, Sendable {
    case newTask
    /// A place by the core's name for it (`today`, `habits`, …).
    case go(String)
    case settings
    /// Ask about the tasks: the app's own, where it has Ask.
    case ask
  }

  /// In the core's order; one this app doesn't know is left out.
  public let commands: [Command]

  public init(_ commands: [Command]) { self.commands = commands }

  private enum Keys: String, CodingKey { case commands }

  private struct Entry: Decodable {
    let kind: String
    let place: String?
  }

  public init(from decoder: any Decoder) throws {
    let entries = try decoder.container(keyedBy: Keys.self).decode([Entry].self, forKey: .commands)
    commands = entries.compactMap {
      switch $0.kind {
      case "newTask": .newTask
      case "go": $0.place.map(Command.go)
      case "settings": .settings
      default: nil
      }
    }
  }

  /// A leading `>` asks for commands only.
  public static func only(_ typed: String) -> Bool {
    typed.first { !$0.isWhitespace } == ">"
  }

  /// Those `typed` asks for, by what `label` calls them (nil: the app has no page for it): the few
  /// that match, none for nothing typed; after a `>` every one that matches, all for nothing more.
  /// A dozen short names, so matching them can happen where they're drawn.
  /// `words`: what else a command is found by.
  public func found(
    _ typed: String, words: (Command) -> [String] = { _ in [] }, label: (Command) -> String?
  ) -> [Command] {
    let only = Self.only(typed)
    let query = only ? String(typed.drop { $0.isWhitespace }.dropFirst()) : typed
    let named = commands.compactMap { command in label(command).map { (command, $0) } }
    if query.allSatisfy(\.isWhitespace) { return only ? named.map(\.0) : [] }
    let matching = named.filter { fuzzyMatches(query: query, title: $0.1, words: words($0.0)) }
    return matching.prefix(only ? 50 : 6).map(\.0)
  }
}
