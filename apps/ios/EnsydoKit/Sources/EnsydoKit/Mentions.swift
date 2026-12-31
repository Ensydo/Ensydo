import Foundation

// @feature:tasks.mentioned-in
/// What links to a task or note: those still to do first, the newest change first.
public struct Mentions: Decodable, Hashable, Sendable {
  public struct From: Decodable, Hashable, Sendable, Identifiable {
    public let id: String
    public let title: String
    /// A note, not a task.
    public let note: Bool
    public let done: Bool
    public let listId: String
    public let listName: String
  }
  public let tasks: [From]
}
