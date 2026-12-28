import EnsydoKit
import SwiftUI

/// A new list, or one's name, description, colour and icon. An area is made and changed here too:
/// to the core it's a list of another kind.
struct ListForm: View {
  /// As it was when this opened, so only what's changed here is written, not what another device
  /// changed meanwhile. Nil: a new one.
  @State private var list: Was?
  private let area: Bool
  /// A new one's id and what was picked for it.
  private let made: (Browse.Place) -> Void
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var name: String
  @State private var about: String
  @State private var color: String?
  @State private var icon: ListIcon?
  @State private var saving = false
  @State private var template: Browse.Template?
  /// The colour it started with.
  private let fresh: String?
  @FocusState private var focused: Bool

  private struct Was {
    let id: String
    let name: String
    var about = ""
    let color: String?
    let icon: ListIcon?
  }

  init(_ list: ListScreen) {
    self.init(
      Was(
        id: list.id, name: list.name, about: list.description ?? "", color: list.color,
        icon: Self.own(list.icon)), area: false)
  }

  init(area: Browse.Place) {
    self.init(
      Was(id: area.id, name: area.name, color: area.color, icon: Self.own(area.icon)), area: true)
  }

  private init(_ was: Was, area: Bool) {
    _list = State(initialValue: was)
    self.area = area
    fresh = was.color
    made = { _ in }
    _name = State(initialValue: was.name)
    _about = State(initialValue: was.about)
    _color = State(initialValue: was.color)
    _icon = State(initialValue: was.icon)
  }

  /// `color`: the one it starts with.
  init(new color: String?, area: Bool = false, made: @escaping (Browse.Place) -> Void) {
    _list = State(initialValue: nil)
    self.area = area
    fresh = color
    self.made = made
    _name = State(initialValue: "")
    _about = State(initialValue: "")
    _color = State(initialValue: color)
    _icon = State(initialValue: nil)
  }

  private static func own(_ icon: ListIcon) -> ListIcon? { icon == .usual ? nil : icon }
  private var named: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  /// It has a name, its own or its template's.
  private var ready: Bool { !named.isEmpty || template != nil }
  /// What a new list can be made from.
  private var templates: [Browse.Template] {
    list == nil && !area ? session.browse.shown.model?.templates ?? [] : []
  }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          VStack(spacing: 8) {
            HStack(spacing: 10) {
              if area {
                AreaMark(icon: icon, color: color)
              } else {
                ListIconView(icon: icon ?? .usual, color: Tone.list(color), size: 22)
              }
              TextField("Name", text: $name, prompt: .quiet("Name"))
                .type(Typography.input)
                .focused($focused)
                .submitLabel(.done)
                .onSubmit { if ready { save() } }
                .accessibilityIdentifier("list name")
            }
            .padding(.horizontal, 14)
            .frame(minHeight: 48)
            .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
            if list != nil, !area {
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
            // @feature:tasks.templates
            if !templates.isEmpty { choice }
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
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button(list == nil ? "Create" : "Save", action: save)
            .disabled(!ready || saving)
            .accessibilityIdentifier("save list")
        }
      }
    }
    .onAppear { if list == nil { focused = true } }
    .presentationDetents([.large])
    .interactiveDismissDisabled(list == nil ? ready : !changes.isEmpty)
  }

  private var choice: some View {
    Menu {
      Picker("Template", selection: Binding { template?.id } set: { take($0) }) {
        Text("Empty list").tag(String?.none)
        ForEach(templates) { Text(Self.word($0)).tag(String?.some($0.id)) }
      }
    } label: {
      HStack(spacing: 8) {
        Text("Template").foregroundStyle(Tone.foreground)
        Spacer(minLength: 8)
        Text(template.map(Self.word) ?? String(localized: "Empty list"))
          .lineLimit(1)
          .foregroundStyle(Tone.mutedForeground)
        Glyph(.chevronDown, 16).foregroundStyle(Tone.mutedForeground)
      }
      .type(Typography.row)
      .padding(.horizontal, 14)
      .frame(minHeight: 48)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("list template")
  }

  private static func word(_ template: Browse.Template) -> String {
    template.name.isEmpty ? String(localized: "Untitled") : template.name
  }

  /// Its icon and colour come along, unless others were chosen already.
  private func take(_ id: String?) {
    let next = templates.first { $0.id == id }
    let look = { (one: Browse.Template?) in one?.icon.flatMap(ListIcon.init(stored:)) }
    if icon == look(template) { icon = look(next) }
    if color == (template?.color ?? fresh) { color = next?.color ?? fresh }
    template = next
  }

  private var title: LocalizedStringKey {
    switch (list == nil, area) {
    case (true, false): "New list"
    case (false, false): "Edit list"
    case (true, true): "New area"
    case (false, true): "Edit area"
    }
  }

  private func create() async -> String? {
    if area {
      await session.createArea(
        named, icon: icon?.stored, color: color, personal: String(localized: "Personal"))
    } else {
      await session.createList(
        named, icon: icon?.stored, color: color, template: template?.id)
    }
  }

  private func save() {
    guard !saving else { return }
    guard let list else {
      saving = true
      Task {
        if let id = await create() {
          let name = named.isEmpty ? template?.name ?? "" : named
          made(.init(id: id, name: name, icon: icon ?? .usual, color: color))
          dismiss()
        }
        saving = false
      }
      return
    }
    session.editList(list.id, changes)
    dismiss()
  }

  /// What's different from when it opened.
  private var changes: [ListChange] {
    guard let list else { return [] }
    var changes: [ListChange] = []
    if named != list.name { changes.append(.name(named)) }
    if color != list.color { changes.append(.color(color)) }
    if icon != list.icon { changes.append(.icon(icon)) }
    if about != list.about { changes.append(.description(about)) }
    return changes
  }
}
