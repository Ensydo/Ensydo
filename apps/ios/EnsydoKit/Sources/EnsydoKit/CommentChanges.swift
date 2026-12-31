/// An edit, a delete and an Undo of a comment, while the core writes them: what they need when that
/// fails. Nothing typed is lost, and what wasn't deleted isn't said to be.
// @feature:comments.reply-edit-delete
struct CommentChanges {
  /// The texts being written, by comment.
  private var saving: [String: Session.CommentEdit] = [:]
  /// The deletes being undone, by comment.
  private var restoring: [String: Undoable] = [:]

  mutating func save(_ edit: Session.CommentEdit, of comment: String) { saving[comment] = edit }
  mutating func restore(_ done: Undoable, of comment: String) { restoring[comment] = done }

  /// What there is to do about the `change` of `comment` that failed with `error`.
  mutating func failed(_ change: String, of comment: String, error: String) -> Failed {
    // Nowhere to be found: there's nothing to put back either.
    let gone = error == "comment_gone"
    var failed = Failed(problem: gone ? error : "comment_unsaved")
    switch change {
    case "edit": failed.edit = saving.removeValue(forKey: comment)
    case "restore":
      let done = restoring.removeValue(forKey: comment)
      if !gone { failed.offered = done }
    default: failed.withdraw = true
    }
    return failed
  }

  struct Failed: Equatable {
    let problem: String
    /// The text to be opened again.
    var edit: Session.CommentEdit?
    /// The Undo that stays offered.
    var offered: Undoable?
    /// It isn't deleted: no Undo for it.
    var withdraw = false
  }
}

extension Session {
  /// A comment's text as it was typed, over the one it was before.
  public struct CommentEdit: Hashable, Sendable {
    public let text: String
    public let over: String
  }

  /// Its editor has it again.
  public func reopened(_ comment: String) { unsavedComments[comment] = nil }

  func commentFailed(_ change: String, _ comment: String, _ error: String) {
    let failed = commentChanges.failed(change, of: comment, error: error)
    if let edit = failed.edit { unsavedComments[comment] = edit }
    if let offered = failed.offered { say(offered) }
    if failed.withdraw, let done = undoable, case .comment(let deleted, _) = done.lost,
      deleted.id == comment
    {
      forget(done)
    }
    problem = failed.problem
  }
}
