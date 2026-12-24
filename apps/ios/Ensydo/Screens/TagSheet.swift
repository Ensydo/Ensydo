import EnsydoKit
import SwiftUI

/// The tags of a task, or of those selected: every tag there is, the ones on ticked, and a field that finds one or makes a new
/// one. A tap is saved at once and the sheet stays.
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
    NavigationStack {
      ScrollView {
        LazyVStack(spacing: 0) {
          field
          if let found = finder.found {
            if found.canCreate {
              row(found.typed, .add, Tone.mutedForeground) { pick(found.typed, add: true) }
                .accessibilityLabel("Add “\(found.typed)”")
            }
            ForEach(found.rows) { tag in
              row(tag.tag, .tag, Tints.color(tag.color), on: tag.on, some: tag.trail) {
                if let add = tag.add { pick(tag.tag, add: add) }
              }
              .disabled(tag.add == nil)
              .accessibilityAddTraits(tag.on ? .isSelected : [])
              .accessibilityIdentifier("tag \(tag.tag)")
            }
          }
        }
        .padding(16)
      }
      .scrollDismissesKeyboard(.interactively)
      .background(Tone.popover)
      .navigationTitle("Tags")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Done") { dismiss() } }
    }
    .presentationDetents([.medium, .large])
    .task(id: Asked(typed: typed, first: finder.first, draft: draft)) {
      await finder.run(typed, draft: draft)
    }
  }

  private var field: some View {
    HStack(spacing: 10) {
      Glyph(.tag, 18).foregroundStyle(Tone.mutedForeground)
      TextField("Add tag", text: $typed, prompt: .quiet("Add tag"))
        .type(Typography.row)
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
    .padding(.horizontal, 12)
    .frame(minHeight: 44)
    .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
    .padding(.bottom, 8)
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

  private func row(
    _ name: String, _ icon: Icon, _ color: Color, on: Bool = false, some: String? = nil,
    pick: @escaping () -> Void
  ) -> some View {
    Button(action: pick) {
      HStack(spacing: 12) {
        Glyph(icon, 18).foregroundStyle(color)
        Text(name).type(Typography.row).foregroundStyle(Tone.foreground).lineLimit(1)
        Spacer(minLength: 0)
        if on {
          Glyph(.check, 18).foregroundStyle(Tone.foreground)
        } else if let some {
          Text(some).type(Typography.meta).monospacedDigit().foregroundStyle(Tone.mutedForeground)
        }
      }
      .padding(.horizontal, 12)
      .frame(minHeight: 48)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }

  private func pick(_ tag: String, add: Bool) {
    if let change { change(tag, add) } else { session.tag(tasks, tag, add: add) }
    typed = ""
  }
}
