import EnsydoKit
import SwiftUI

/// The tags of a task, or of those selected: every tag there is, the ones on ticked, and a field
/// that finds one or makes a new one. A tap is saved at once and the sheet stays.
struct TagSheet: View {
  let tasks: [String]
  /// A new task's tags so far, and where its taps go.
  private let draft: [String]?
  private let change: ((String, Bool) -> Void)?
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var finder: TagFinder
  @State private var typed = ""
  /// Return was hit before the core had read what's typed.
  @State private var entered = false

  /// `many`: a selection's.
  init(tasks: [String], many: Bool = false, hub: ScreenHub) {
    self.tasks = tasks
    draft = nil
    change = nil
    _finder = State(initialValue: TagFinder(tasks, many: many, hub))
  }

  init(draft: [String], hub: ScreenHub, change: @escaping (String, Bool) -> Void) {
    tasks = []
    self.draft = draft
    self.change = change
    _finder = State(initialValue: TagFinder([], hub))
  }

  private struct Asked: Hashable {
    let typed: String
    let first: [String]?
    let draft: [String]?
  }

  var body: some View {
    PickPages(first: 0, path: .constant([]), done: { dismiss() }, title: { _ in "Tags" }) { _ in
      field
      if let found = finder.found, found.canCreate || !found.rows.isEmpty {
        PickGroup {
          if found.canCreate {
            PickRow(verbatim: found.typed, .add, id: "new tag") { pick(found.typed, add: true) }
              .accessibilityLabel("Add “\(found.typed)”")
          }
          ForEach(found.rows) { tag in
            PickRow(
              verbatim: tag.tag, dot: Tints.color(tag.color), checked: tag.on, some: tag.trail,
              id: "tag \(tag.tag)"
            ) {
              if let add = tag.add { pick(tag.tag, add: add) }
            }
            .disabled(tag.add == nil)
          }
        }
      }
    }
    .task(id: Asked(typed: typed, first: finder.first, draft: draft)) { [typed, draft] in
      await finder.run(typed, draft: draft)
    }
  }

  private var field: some View {
    HStack(spacing: 14) {
      Glyph(.tag, 20).foregroundStyle(Tone.mutedForeground).frame(width: 22)
      TextField("Find or add a tag", text: $typed, prompt: .quiet("Find or add a tag"))
        .type(Typography.rowTitle)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .submitLabel(.done)
        .onSubmit {
          entered = true
          enter()
        }
        .onChange(of: typed) { entered = false }
        .onChange(of: finder.asked) { enter() }
        .accessibilityIdentifier("tag field")
    }
    .padding(.horizontal, 16)
    .frame(minHeight: 52)
    .background(Tone.cardsCard, in: .rect(cornerRadius: Corner.card, style: .continuous))
  }

  /// Adds what's typed, once the core has read that text and not the one before it.
  private func enter() {
    guard entered, finder.asked == typed, let found = finder.found else { return }
    entered = false
    guard !found.typed.isEmpty else { return }
    let same =
      found.rows.first { $0.tag == found.typed }
      ?? found.rows.first { $0.tag.caseInsensitiveCompare(found.typed) == .orderedSame }
    if found.canCreate {
      pick(found.typed, add: true)
    } else if let same, !same.on, same.add == true {
      pick(same.tag, add: true)
    } else if same?.on == true {
      typed = ""
    }
  }

  private func pick(_ tag: String, add: Bool) {
    if let change { change(tag, add) } else { session.tag(tasks, tag, add: add) }
    typed = ""
  }
}
