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
  /// `task`: the one whose card showed it. `was`: its text as the edit began; what came into it
  /// since stays.
  public func edit(
    _ comment: TaskCard.Comment, on task: String, _ body: String, over was: String
  ) {
    commentChanges.save(
      .init(comment: comment.id, task: task, at: comment.createdAt, text: body, over: was))
    change(comment, on: task, was: was, "edit", ["body": .string(body)])
  }

  public func delete(_ comment: TaskCard.Comment, on task: String) {
    // First: it's taken back when the delete fails.
    say(Undoable(lost: .comment(comment, task: task)))
    change(comment, on: task, was: comment.body, "delete")
  }

  public func restore(_ comment: TaskCard.Comment, on task: String) {
    change(comment, on: task, was: comment.body, "restore")
  }

  /// Says where the comment was, too: on a task that has just moved to another list it's a new one.
  private func change(
    _ comment: TaskCard.Comment, on task: String, was: String, _ event: String,
    _ fields: [String: JSON] = [:]
  ) {
    var fields = fields
    fields["id"] = .string(comment.id)
    fields["was"] = .string(was)
    if let at = comment.createdAt {
      fields["on"] = ["taskId": .string(task), "createdAt": .string(at)]
    }
    fields["event"] = .string(event)
    let id = comment.id
    let store = kept?.store
    let taken = sent("comments", fields) { [weak self] in
      guard let self else { return }
      Task { @MainActor in self.commentRefused(event, id, of: store) }
    }
    if !taken { commentFailed(event, id, "refused") }
  }

  /// Read up to the newest the card showed (`TaskCard.readUpTo`).
  public func read(commentsOn task: String, upTo at: String) {
    send("comments", "markRead", ["taskId": .string(task), "at": .string(at)])
  }

  /// What's written and not sent, kept on this device until it is.
  public func draft(_ body: String, on task: String) {
    send("screens", "commentDraft", ["task": .string(task), "body": .string(body)])
  }
}
