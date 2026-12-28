import EnsydoKit
import SwiftUI

struct TagsPage: View {
  let tags: [Settings.Tag]
  @State private var editing: Settings.Tag?

  var body: some View {
    SettingsGroup(
      hint: tags.isEmpty
        ? nil
        : "Rename a tag or change its colour. A rename changes it on every task that has it."
    ) {
      if tags.isEmpty {
        Text("No tags yet. Add one to a task and it shows up here.")
          .type(Typography.body).foregroundStyle(Tone.mutedForeground)
      }
      ForEach(tags) { tag in
        Button { editing = tag } label: {
          HStack(spacing: 12) {
            Circle().fill(Tints.color(tag.color)).frame(width: 10, height: 10).frame(width: 22)
            Text(tag.tag).foregroundStyle(Tone.foreground).lineLimit(1)
            Spacer(minLength: 0)
            Text("\(Int(tag.open))").foregroundStyle(Tone.mutedForeground)
              .accessibilityLabel("\(Int(tag.open)) open tasks")
          }
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("tag \(tag.tag)")
      }
    }
    .sheet(item: $editing) { EditTag(tag: $0).says() }
  }
}

private struct EditTag: View {
  let tag: Settings.Tag
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var name: String
  /// nil: the tag's own.
  @State private var color: String?
  @State private var removing = false

  init(tag: Settings.Tag) {
    self.tag = tag
    _name = State(initialValue: tag.tag)
    _color = State(initialValue: tag.picked ? tag.color : nil)
  }

  private var named: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  /// The core drops these around a tag, and a tag of nothing else isn't one.
  private var nameless: Bool { named.allSatisfy { "#/".contains($0) || $0.isWhitespace } }

  var body: some View {
    NavigationStack {
      List {
        SettingsGroup(
          hint:
            "Renaming changes the tag on every task that has it. A name that exists merges the two."
        ) {
          TextField("Tag name", text: $name, prompt: .quiet("Tag name"))
            .textInputAutocapitalization(.never)
            .submitLabel(.done)
            .accessibilityIdentifier("tag name")
        }
        SettingsGroup("Colour") {
          LazyVGrid(columns: [GridItem(.adaptive(minimum: 44), spacing: 4)], spacing: 4) {
            Swatch(fill: tag.picked ? Tone.habitNeutral : Tints.color(tag.color), on: color == nil) { color = nil }
              .accessibilityLabel("Automatic")
            ForEach(Tints.names, id: \.self) { value in
              Swatch(fill: Tints.color(value), on: color == value) { color = value }
                .accessibilityLabel(Words.color(value))
            }
          }
        }
        SettingsGroup {
          Button("Remove tag", role: .destructive) { removing = true }
        }
      }
      .settingsList()
      .navigationTitle("Edit tag")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save", action: save).disabled(nameless)
        }
      }
      .unsaved(name != tag.tag)
      .confirmationDialog(
        "Take “\(tag.tag)” off every task?", isPresented: $removing, titleVisibility: .visible
      ) {
        Button("Remove tag", role: .destructive) {
          session.removeTag(tag.tag)
          dismiss()
        }
      }
    }
  }

  private func save() {
    // The colour first: a rename takes it along.
    if color != (tag.picked ? tag.color : nil) { session.colorTag(tag.tag, color) }
    if named != tag.tag { session.renameTag(tag.tag, to: named) }
    dismiss()
  }
}
