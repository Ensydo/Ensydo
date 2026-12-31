/// An edit, a delete and an Undo of a comment, while the core writes them: what they need when that
/// fails. Nothing typed is lost, and what wasn't deleted isn't said to be.
// @feature:comments.reply-edit-delete
struct CommentChanges {
  /// The texts being written, by comment.
  private var saving: [String: CommentEdit] = [:]
  /// The deletes being undone, by comment.
  private var restoring: [String: Undoable] = [:]

  mutating func save(_ edit: CommentEdit) { saving[edit.comment] = edit }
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
    var edit: CommentEdit?
    /// The Undo that stays offered.
    var offered: Undoable?
    /// It isn't deleted: no Undo for it.
    var withdraw = false
  }
}

/// A comment's text as it was typed, over the one it was before.
public struct CommentEdit: Hashable, Sendable {
  let comment: String
  /// Where it was, and when it was written: they find it again once its task is moved.
  let task: String
  let at: String?
  public let text: String
  public let over: String
}

extension Typed {
  /// What a comment's `field` holds when its row is there (again), nil being closed. What was typed in
  /// it comes first, then the edit its card closed over (`kept`), then one that couldn't be saved
  /// (`failed`), which waits for its turn. `reopened`: the field has the failed one now.
  // @feature:comments.reply-edit-delete
  public static func resumed(_ field: Typed?, kept: Typed? = nil, failed: CommentEdit?) -> (
    field: Typed?, reopened: Bool
  ) {
    if let field, field.changed { return (field, false) }
    if let kept, kept.changed { return (kept, false) }
    guard let failed else { return (field, false) }
    var typed = Typed(failed.over)
    typed.text = failed.text
    return (typed, true)
  }
}

extension TaskCard {
  /// The one of `edits` that `comment` of this card is to be opened with again: its own, or one of
  /// the comment it was before its task moved here.
  public func unsaved(of comment: Comment, in edits: [CommentEdit]) -> CommentEdit? {
    guard comment.own else { return nil }
    if let own = edits.first(where: { $0.comment == comment.id }) { return own }
    let shown = Set(comments.map(\.id))
    return edits.first { edit in
      guard let at = edit.at, at == comment.createdAt, !shown.contains(edit.comment),
        former?.contains(edit.task) == true
      else { return false }
      // Several of one moment, an import's: the one that says what this one did.
      let same = comments.filter { $0.own && $0.createdAt == at }
      return same.count == 1 || same.first { $0.body == edit.over }?.id == comment.id
    }
  }
}

extension Session {
  /// Its editor has it again.
  public func reopened(_ edit: CommentEdit) {
    if let i = unsavedComments.firstIndex(of: edit) { unsavedComments.remove(at: i) }
  }

  func commentFailed(_ change: String, _ comment: String, _ error: String) {
    let failed = commentChanges.failed(change, of: comment, error: error)
    if let edit = failed.edit { unsavedComments.append(edit) }
    if let offered = failed.offered { say(offered) }
    if failed.withdraw, let done = undoable, case .comment(let deleted, _) = done.lost,
      deleted.id == comment
    {
      forget(done)
    }
    problem = failed.problem
  }
}
