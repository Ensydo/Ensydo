import Foundation

/// What was typed and isn't in the store. An ended login locks the app by itself (EndedLogin.swift),
/// and that must not cost anybody a word: it waits while a form has some, and what a closed one
/// left is kept for the same store's next opening.
extension Session {
  /// A new task written and not added.
  struct Unadded {
    let store: String
    let title: String
    var rest: NewTask.Draft
  }

  /// What was typed in the pages that keep it while the app runs, as their store closed.
  struct Unsent {
    let feedback: Feedback.Draft
    /// The tasks to import.
    let pasted: String
  }

  /// Something that's open would be lost by closing it.
  public var hasUnsaved: Bool { !unsavedForms.isEmpty }

  /// A form has text in it that's nowhere else, or has none any more.
  public func unsaved(_ form: UUID, _ has: Bool) {
    guard has != unsavedForms.contains(form) else { return }
    if has { unsavedForms.insert(form) } else { unsavedForms.remove(form) }
  }

  /// The open store: what a form left is kept for it, also once it's closed.
  public var openStore: String? { kept?.store }

  /// `first`: before the others.
  public func leave(_ title: String, _ rest: NewTask.Draft, in store: String?, first: Bool = false) {
    guard let store else { return }
    unadded.insert(Unadded(store: store, title: title, rest: rest), at: first ? 0 : unadded.count)
  }

  /// Files picked for a new task that came after its form closed, or that an earlier run left: with
  /// what's kept of one, or a new one's.
  public func leave(_ files: [Picked], in store: String?) {
    guard let store else { return }
    let known = Set(unaddedFiles(in: store).map(\.id))
    let files = files.filter { !known.contains($0.id) }
    guard !files.isEmpty else { return }
    if let at = unadded.lastIndex(where: { $0.store == store }) {
      unadded[at].rest.files += files
    } else {
      var rest = NewTask.Draft()
      rest.files = files
      leave("", rest, in: store)
    }
  }

  /// A picture's edited one, in its place if that's still there.
  func leave(_ file: Picked, of original: String?, in store: String) {
    for at in unadded.indices where unadded[at].store == store {
      guard let i = unadded[at].rest.files.firstIndex(where: { $0.id == original }) else { continue }
      files.letGo([unadded[at].rest.files[i]])
      unadded[at].rest.files[i] = file
      return
    }
    leave([file], in: store)
  }

  func unaddedFiles(in store: String) -> [Picked] {
    unadded.filter { $0.store == store }.flatMap(\.rest.files)
  }

  // @feature:comments.reply-edit-delete
  /// The edit of a comment its card closed over, for when it's open again.
  public func leave(_ edit: Typed, of comment: String, in store: String?) {
    guard let store else { return }
    commentEdits[store, default: [:]][comment] = edit
  }

  public func takeEdit(of comment: String) -> Typed? {
    guard let store = openStore else { return nil }
    return commentEdits[store]?.removeValue(forKey: comment)
  }

  /// The next new task written and not added here, which is then its form's.
  public func takeUnadded() -> (title: String, rest: NewTask.Draft)? {
    guard let at = unadded.firstIndex(where: { $0.store == kept?.store }) else { return nil }
    let taken = unadded.remove(at: at)
    return (taken.title, taken.rest)
  }
}
