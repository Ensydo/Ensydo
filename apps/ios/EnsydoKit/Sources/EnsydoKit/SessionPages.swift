import Foundation

// What the pages about people, what's new and the calendar tell the core.

extension Session {
  /// The user has looked at Updates: what's in those spaces isn't new any more.
  public func looked(at spaces: [String]) {
    if !spaces.isEmpty { send("updates", "look", ["spaces": .array(spaces.map(JSON.string))]) }
  }

  /// Seen on every device, but still to be done.
  public func seen(_ missed: [Updates.Missed]) {
    for one in missed where !one.seen {
      send(
        "reminder", "seen", ["ids": .array([.string(one.last.id)]), "at": .int(Int64(one.last.at))])
    }
  }

  /// What a missed reminder was about is done, on the day it was for.
  public func done(_ missed: Updates.Missed) {
    send("reminder", "done", ["id": .string(missed.last.id), "occ": .string(missed.last.occ)])
  }

  public func snooze(_ missed: Updates.Missed) {
    send("reminder", "snooze", ["id": .string(missed.last.id), "until": "short"])
  }
}

// MARK: Comments

extension Session {
  /// `was`: its text as the edit began; what came into it since stays.
  public func edit(_ comment: TaskCard.Comment, _ body: String, over was: String) {
    send(
      "comments", "edit",
      ["id": .string(comment.id), "body": .string(body), "was": .string(was)])
  }

  public func deleteComment(_ id: String) {
    send("comments", "delete", ["id": .string(id)])
    say(Undoable(lost: .comment(id)))
  }
  public func restoreComment(_ id: String) { send("comments", "restore", ["id": .string(id)]) }

  /// Read up to the newest the card showed (`TaskCard.readUpTo`).
  public func read(commentsOn task: String, upTo at: String) {
    send("comments", "markRead", ["taskId": .string(task), "at": .string(at)])
  }

  /// What's written and not sent, kept on this device until it is.
  public func draft(_ body: String, on task: String) {
    send("screens", "commentDraft", ["task": .string(task), "body": .string(body)])
  }
}
