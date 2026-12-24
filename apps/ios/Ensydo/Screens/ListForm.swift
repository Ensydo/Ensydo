import EnsydoKit
import SwiftUI

/// A new list, or one's name, description, colour and icon.
struct ListForm: View {
  /// Nil: a new one.
  private let list: ListScreen?
  /// A new one's id and what was picked for it.
  private let made: (Browse.Place) -> Void
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var name: String
  @State private var about: String
  @State private var color: String?
  @State private var icon: ListIcon?
  @State private var saving = false
  @FocusState private var focused: Bool

  init(_ list: ListScreen) {
    self.list = list
    made = { _ in }
    _name = State(initialValue: list.name)
    _about = State(initialValue: list.description ?? "")
    _color = State(initialValue: list.color)
    _icon = State(initialValue: Self.own(list.icon))
  }

  /// `color`: the one it starts with.
  init(new color: String?, made: @escaping (Browse.Place) -> Void) {
    list = nil
    self.made = made
    _name = State(initialValue: "")
    _about = State(initialValue: "")
    _color = State(initialValue: color)
    _icon = State(initialValue: nil)
  }

  private static func own(_ icon: ListIcon) -> ListIcon? { icon == .usual ? nil : icon }
  private var named: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          VStack(spacing: 8) {
            HStack(spacing: 10) {
              ListIconView(icon: icon ?? .usual, color: Tone.list(color), size: 22)
              TextField("Name", text: $name, prompt: .quiet("Name"))
                .type(Typography.input)
                .focused($focused)
                .submitLabel(.done)
                .onSubmit { if !named.isEmpty { save() } }
                .accessibilityIdentifier("list name")
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 48)
            .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
            if list != nil {
              TextField(
                "Description", text: $about, prompt: .quiet("Add a description"), axis: .vertical
              )
              .type(Typography.input)
              .lineLimit(1...6)
              .padding(.horizontal, 14)
              .padding(.vertical, 12)
              .frame(minHeight: 48)
              .background(
                Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous)
              )
              .accessibilityIdentifier("list description")
            }
          }
          LazyVGrid(columns: [GridItem(.adaptive(minimum: 44), spacing: 4)], spacing: 4) {
            Swatch(fill: Tone.list(nil), on: color == nil) { color = nil }
              .accessibilityLabel("No colour")
            ForEach(Tints.names, id: \.self) { value in
              Swatch(fill: Tone.list(value), on: color == value) { color = value }
                .accessibilityLabel(Words.color(value))
            }
          }
          IconChooser(picked: icon, color: Tone.list(color)) { icon = $0 }
        }
        .padding(16)
      }
      .scrollDismissesKeyboard(.interactively)
      .background(Tone.background)
      .navigationTitle(list == nil ? "New list" : "Edit list")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button(list == nil ? "Create" : "Save", action: save)
            .disabled(named.isEmpty || saving)
            .accessibilityIdentifier("save list")
        }
      }
    }
    .onAppear { if list == nil { focused = true } }
    .presentationDetents([.large])
  }

  private func save() {
    guard !saving else { return }
    guard let list else {
      saving = true
      Task {
        if let id = await session.createList(named, icon: icon?.stored, color: color) {
          made(.init(id: id, name: named, icon: icon ?? .usual, color: color))
          dismiss()
        }
        saving = false
      }
      return
    }
    var changes: [ListChange] = []
    if named != list.name { changes.append(.name(named)) }
    if color != list.color { changes.append(.color(color)) }
    if icon != Self.own(list.icon) { changes.append(.icon(icon)) }
    if about != list.description ?? "" { changes.append(.description(about)) }
    session.editList(list.id, changes)
    dismiss()
  }
}
