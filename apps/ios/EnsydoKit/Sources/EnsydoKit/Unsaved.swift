import Foundation

/// What was typed and isn't in the store. An ended login locks the app by itself (EndedLogin.swift),
/// and that must not cost anybody a word: it waits while a form has some, and what a closed one
/// left is kept for the same store's next opening.
extension Session {
  /// A new task written and not added.
  struct Unadded {
    let store: String
    let title: String
    let rest: NewTask.Draft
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
    if has { unsavedForms.insert(form) } else { unsavedForms.remove(form) }
  }

  /// The open store: what a form left is kept for it, also once it's closed.
  public var openStore: String? { kept?.store }

  /// `first`: before the others.
  public func leave(_ title: String, _ rest: NewTask.Draft, in store: String?, first: Bool = false) {
    guard let store else { return }
    unadded.insert(Unadded(store: store, title: title, rest: rest), at: first ? 0 : unadded.count)
  }

  /// The next new task written and not added here, which is then its form's.
  public func takeUnadded() -> (title: String, rest: NewTask.Draft)? {
    guard let at = unadded.firstIndex(where: { $0.store == kept?.store }) else { return nil }
    let taken = unadded.remove(at: at)
    return (taken.title, taken.rest)
  }
}
