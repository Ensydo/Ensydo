import EnsydoKit
import SwiftUI

/// A new list, or one's name, description, colour and icon, which are on a page of their own
/// (Android's ListEditSheet.kt). An area is made and changed here too: to the core it's a list of
/// another kind.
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
  @State private var layout = Layout.list
  /// The area a new one goes in; nil: the first of `areas`.
  @State private var into: String?
  /// Its tasks show its colour; nil: not changed here.
  @State private var marked: Bool?
  @State private var path: [Page] = []
  /// The colour it started with.
  private let fresh: String?
  @FocusState private var focused: Bool
  @State private var describing = false

  // @feature:notes.notebook
  /// How a new one shows; each kind has the icon it starts with.
  private enum Layout: String {
    case list, board, notebook

    var icon: ListIcon? {
      switch self {
      case .list: nil
      case .board: .lucide("square-kanban")
      case .notebook: .lucide("notebook-pen")
      }
    }
    var about: LocalizedStringKey {
      switch self {
      case .list:
        "Tasks in order, in sections if you like. For errands, shopping and everyday to-dos. You can change this any time under View."
      case .board:
        "Cards in columns you drag between, like To do → Doing → Done. For projects with stages. You can change this any time under View."
      case .notebook:
        "Notes, each a page with its own tasks. For ideas, meeting notes and recipes. You can change this any time under View."
      }
    }
  }

  private enum Page: Hashable { case form, look }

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

  /// The user's own, where a new list can go.
  private var areas: [Browse.Place] {
    guard list == nil, !area else { return [] }
    return (session.browse.shown.model?.areas ?? [])
      .filter { $0.mine == true && !$0.legacy && !$0.shared }.compactMap(\.place)
  }
  private var wasMarked: Bool {
    guard let list, let areas = session.browse.shown.model?.areas else { return false }
    return areas.contains { $0.lists.contains { $0.id == list.id && $0.marked == true } }
  }

  var body: some View {
    PickPages(first: Page.form, path: $path) {
      $0 == .form ? title : "Icon and colour"
    } content: { page in
      switch page {
      case .form: form
      case .look: look
      }
    }
    .onAppear { if list == nil { focused = true } }
    .unsaved(name != list?.name ?? "" || about != list?.about ?? "")
  }

  @ViewBuilder private var form: some View {
    FormCard {
      HStack(alignment: .bottom, spacing: 10) {
        Button {
          (focused, describing) = (false, false)
          path = [.look]
        } label: {
          Group {
            if area {
              AreaMark(icon: icon, color: color)
            } else {
              ListIconView(icon: icon ?? .usual, color: Tone.list(color), size: 22)
            }
          }
          .frame(width: 48, height: 48)
          .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Icon and colour")
        .accessibilityIdentifier("list look")
        VStack(alignment: .leading, spacing: 6) {
          label("Name")
          TextField("Name", text: $name, prompt: Text(verbatim: ""))
            .type(Typography.input)
            .focused($focused)
            .submitLabel(.done)
            .onSubmit { if ready { save() } }
            .accessibilityIdentifier("list name")
            .padding(.horizontal, 14)
            .frame(minHeight: 48)
            .background(
              Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
        }
      }
      if list != nil, !area {
        NoteEditor(
          text: $about, writing: $describing, prompt: "Add a description", name: "list description",
          style: Typography.input
        )
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(minHeight: 48)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
      }
    }
    if list == nil, !area { kind }
    let areas = areas
    if areas.count > 1 || !templates.isEmpty {
      FormCard {
        if areas.count > 1 { place(areas) }
        // @feature:tasks.templates
        if !templates.isEmpty { choice }
      }
    }
    // @feature:lists.color-on-tasks
    if list != nil, !area {
      Toggle(isOn: Binding { marked ?? wasMarked } set: { marked = $0 }) {
        Text("Show the list colour on its tasks in Today and other mixed views")
          .type(Typography.row).foregroundStyle(Tone.foreground)
      }
      .disabled(color == nil && !wasMarked)
      .padding(.horizontal, 16)
      .padding(.vertical, 12)
      .background(Tone.cardsCard, in: .rect(cornerRadius: Corner.card, style: .continuous))
      .accessibilityIdentifier("list mark tasks")
    }
    WideButton(list != nil ? "Save" : area ? "Create area" : "Create list", action: save)
      .disabled(!ready || saving)
      .accessibilityIdentifier("save list")
  }

  private func label(_ words: LocalizedStringKey) -> some View {
    Text(words).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
      .accessibilityHidden(true)
  }

  private var kind: some View {
    FormCard {
      Picker(
        "Layout",
        selection: Binding { layout } set: { now in
          // It takes the kind's icon, unless another was chosen already.
          let usual = template?.icon.flatMap(ListIcon.init(stored:))
          if usual == nil, icon == layout.icon {
            icon = now.icon
          }
          layout = now
        }
      ) {
        Text("List").tag(Layout.list)
        Text("Board").tag(Layout.board)
        Text("Notebook").tag(Layout.notebook)
      }
      .pickerStyle(.segmented)
      Text(layout.about).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        .fixedSize(horizontal: false, vertical: true)
    }
  }

  private func place(_ areas: [Browse.Place]) -> some View {
    let picked = areas.first { $0.id == into } ?? areas[0]
    return VStack(alignment: .leading, spacing: 6) {
      label("Area")
      HeldMenu {
        Picker("Area", selection: Binding { picked.id } set: { into = $0 }) {
          ForEach(areas) { Text(verbatim: $0.name).tag($0.id) }
        }
      } label: {
        field {
          AreaMark(icon: picked.icon, color: picked.color)
          Text(verbatim: picked.name).lineLimit(1).foregroundStyle(Tone.foreground)
        }
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("list area")
    }
  }

  private func field(@ViewBuilder _ shown: () -> some View) -> some View {
    HStack(spacing: 10) {
      shown()
      Spacer(minLength: 8)
      Glyph(.chevronDown, 18).foregroundStyle(Tone.mutedForeground)
    }
    .type(Typography.row)
    .padding(.horizontal, 14)
    .frame(minHeight: 48)
    .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
    .contentShape(.rect)
  }

  @ViewBuilder private var look: some View {
    FormCard {
      LazyVGrid(columns: [GridItem(.adaptive(minimum: 44), spacing: 4)], spacing: 4) {
        Swatch(fill: Tone.list(nil), on: color == nil) { color = nil }
          .accessibilityLabel("No colour")
        ForEach(Tints.names, id: \.self) { value in
          Swatch(fill: Tone.list(value), on: color == value) { color = value }
            .accessibilityLabel(Words.color(value))
        }
      }
    }
    FormCard { IconChooser(picked: icon, color: Tone.list(color)) { icon = $0 } }
  }

  private var choice: some View {
    VStack(alignment: .leading, spacing: 6) {
      label("Template")
      HeldMenu {
        Picker("Template", selection: Binding { template?.id } set: { take($0) }) {
          Text("Empty list").tag(String?.none)
          ForEach(templates) { Text(Self.word($0)).tag(String?.some($0.id)) }
        }
      } label: {
        field {
          Text(template.map(Self.word) ?? String(localized: "Empty list")).lineLimit(1)
            .foregroundStyle(Tone.foreground)
        }
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("list template")
    }
  }

  private static func word(_ template: Browse.Template) -> String {
    template.name.isEmpty ? String(localized: "Untitled") : template.name
  }

  /// Its icon and colour come along, unless others were chosen already.
  private func take(_ id: String?) {
    let next = templates.first { $0.id == id }
    let look = { (one: Browse.Template?) in
      one?.icon.flatMap(ListIcon.init(stored:)) ?? layout.icon
    }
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
        named, icon: icon?.stored, color: color, layout: layout.rawValue, template: template?.id,
        into: areas.count > 1 ? into ?? areas[0].id : nil)
    }
  }

  private func save() {
    guard !saving else { return }
    NoteEditor.settle()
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
    if about != list.about { changes.append(.description(about, over: list.about)) }
    if let marked, marked != wasMarked { changes.append(.marked(marked)) }
    return changes
  }
}
