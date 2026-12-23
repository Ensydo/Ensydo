import EnsydoKit
import SwiftUI

/// Beside a list's name: how it's shown, and what can be done with it.
struct ListTools: View {
  let page: Listing<ListScreen>
  let list: ListScreen
  /// Opens its copy, once it's made.
  let show: (Browse.Place) -> Void
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var editing = Launch.edit
  @State private var asking: MoveTarget?
  @State private var confirming = false

  private var name: String { list.name.isEmpty ? String(localized: "Untitled") : list.name }

  var body: some View {
    HStack(spacing: 0) {
      ViewButton(page: page, open: Launch.view)
      if list.area != true {
        Menu { items } label: { Tool(.more) }
          .buttonStyle(.plain)
          .accessibilityLabel("More")
          .accessibilityIdentifier("list menu")
      }
    }
    .pageTools()
    .sheet(isPresented: $editing) { EditList(list: list).says() }
    .alert(
      asking?.ask?.kind == "unshare" ? "Stop sharing “\(name)”?" : "Share “\(name)”?",
      isPresented: $confirming,
      presenting: asking
    ) { to in
      if to.ask?.kind == "unshare" {
        Button("Keep sharing") { session.moveList(list.id, toArea: to.id) }
        Button("Stop sharing", role: .destructive) {
          session.moveList(list.id, toArea: to.id, stop: true)
        }
      } else {
        Button("Share") { session.moveList(list.id, toArea: to.id) }
      }
      Button("Cancel", role: .cancel) {}
    } message: { to in
      if to.ask?.kind == "unshare" {
        Text(
          "It’s shared because it’s in \(area(to.ask?.area)). If you move it out, you can keep sharing it with the same people or keep it just for you."
        )
      } else {
        Text("Everyone in \(area(to.name)) will see “\(name)” and its tasks.")
      }
    }
  }

  private func area(_ name: String?) -> String {
    if let name, !name.isEmpty { name } else { String(localized: "Untitled") }
  }

  @ViewBuilder private var items: some View {
    if !list.inbox {
      Button { editing = true } label: { label("Edit list", .edit) }
    }
    if let areas = list.moveTargets, !areas.isEmpty {
      Menu {
        ForEach(areas) { to in
          Toggle(
            area(to.name),
            isOn: .init(
              get: { to.here == true },
              set: { on in
                guard on else { return }
                if to.ask == nil {
                  session.moveList(list.id, toArea: to.id)
                } else {
                  asking = to
                  confirming = true
                }
              }))
        }
      } label: {
        label("Move to area", .move)
      }
    }
    if !list.archived {
      Button {
        Task {
          let copied = String(localized: "\(name) (copy)")
          guard let id = await session.duplicateList(list.id, name: copied) else { return }
          show(.init(id: id, name: copied, icon: list.icon, color: list.color))
        }
      } label: {
        label("Duplicate", .copy)
      }
    }
    if !list.inbox, list.member != true {
      Button {
        session.archiveList(list.id, !list.archived)
        if !list.archived { dismiss() }
      } label: {
        label(list.archived ? "Take out of the archive" : "Archive", .archive)
      }
      Button(role: .destructive) {
        session.trashList(list.id)
        dismiss()
      } label: {
        label("Delete", .trash)
      }
    }
  }

  private func label(_ name: LocalizedStringKey, _ icon: Icon) -> some View {
    Label { Text(name) } icon: { icon.image() }
  }
}

/// A list's view options: how it's sorted and grouped, how much of a task shows, and how that
/// stands against this device's defaults. They apply at once, on the page behind.
/// One of a page's buttons beside its name.
struct Tool: View {
  let icon: Icon
  init(_ icon: Icon) { self.icon = icon }

  var body: some View {
    Glyph(icon, 20).frame(width: 44, height: 44).contentShape(.rect)
  }
}

extension View {
  /// Beside a page's name: the icons end where the rows do, their tap areas past them.
  func pageTools() -> some View { foregroundStyle(Tone.foreground).padding(.trailing, -12) }
}

/// Opens how a page is shown.
struct ViewButton<Model: Viewed>: View {
  let page: Listing<Model>
  @State var open = false

  var body: some View {
    Button { open = true } label: { Tool(.view) }
      .buttonStyle(.plain)
      .accessibilityLabel("View")
      .accessibilityIdentifier("view options")
      .popover(isPresented: $open, arrowEdge: .top) {
        ViewCard(page: page).presentationCompactAdaptation(.popover)
      }
  }
}

/// How a page is shown.
private struct ViewCard<Model: Viewed>: View {
  let page: Listing<Model>
  @State private var more = false

  var body: some View {
    if let o = page.shown.model?.options {
      // Scrolls where large text or a phone on its side leaves no room for it all.
      ScrollView { card(o) }.scrollBounceBehavior(.basedOnSize).frame(width: 320)
    }
  }

  private func card(_ o: ListOptions) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      field("Sort") {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 6) { sorting(o) }
          VStack(spacing: 6) { sorting(o) }
        }
      }
      if !o.groupings.isEmpty {
        field("Group") {
          choice("Group", o.groupings, o.group, Self.grouping, id: "group") {
            page.choose("group", .string($0))
          }
        }
      }
      Toggle("Show completed", isOn: Bindable(page).showsDone).type(Typography.row)
        .padding(.horizontal, 2)
      Button {
        withAnimation(.snappy) { more.toggle() }
      } label: {
        HStack(spacing: 4) {
          Text("More").type(Typography.xs)
          Glyph(.chevronDown, 14).rotationEffect(.degrees(more ? 180 : 0))
        }
        .foregroundStyle(Tone.mutedForeground)
        .frame(minHeight: 32)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityIdentifier("view more")
      if more {
        field("Title lines") {
          Picker(
            "Title lines",
            selection: .init(get: { o.lines }, set: { page.choose("lines", .int(Int64($0))) })
          ) {
            ForEach(o.lineChoices, id: \.self) {
              if $0 == 0 { Text("All") } else { Text(verbatim: "\($0)") }
            }
          }
          .pickerStyle(.segmented)
        }
        if page.isList {
          Toggle(
            "Description",
            isOn: .init(get: { o.notes }, set: { page.choose("notes", .bool($0)) })
          )
          .type(Typography.row)
          .padding(.horizontal, 2)
        } else if Model.self == Today.self {
          field("Overdue") {
            Picker(
              "Overdue",
              selection: .init(
                get: { o.overdueLast }, set: { page.choose("overdue", $0 ? "bottom" : nil) })
            ) {
              Text("Top").tag(false)
              Text("Bottom").tag(true)
            }
            .pickerStyle(.segmented)
          }
        }
      }
      if page.isList {
        defaults(o)
      } else if page.look.isChosen {
        Button("Reset") { page.reset() }
          .buttonStyle(.plain).type(Typography.body).frame(minHeight: 36)
      }
    }
    .foregroundStyle(Tone.foreground)
    .tint(Tone.primary)
    .padding(16)
  }

  @ViewBuilder private func sorting(_ o: ListOptions) -> some View {
    choice("Sort", o.sortings, o.sort, Self.sorting, id: "sort") { page.choose("sort", .string($0)) }
    if o.dirApplies {
      let words = Self.direction(o.sort, up: o.dir == "asc")
      Button {
        page.choose("dir", o.dir == "asc" ? "desc" : "asc")
      } label: {
        HStack(spacing: 6) {
          Glyph(o.dir == "asc" ? .ascending : .descending, 16)
          Text(words).type(Typography.body).lineLimit(1).fixedSize()
        }
        .padding(.horizontal, 10)
        .frame(minHeight: 44)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Order")
      .accessibilityValue(words)
      .accessibilityIdentifier("view order")
    }
  }

  @ViewBuilder private func defaults(_ o: ListOptions) -> some View {
    let changed = o.changed.compactMap(Self.changed)
    if changed.isEmpty {
      Text("Same as your defaults").type(Typography.xs).foregroundStyle(Tone.mutedForeground)
    } else {
      VStack(alignment: .leading, spacing: 4) {
        Text("Changed: \(changed.formatted(.list(type: .and)))")
          .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        HStack(spacing: 20) {
          Button("Reset") { page.reset() }
          Button("Use for new lists") { page.useForNewLists() }.foregroundStyle(Tone.primaryText)
        }
        .buttonStyle(.plain)
        .type(Typography.body)
        .frame(minHeight: 36)
      }
    }
  }

  private func field(_ name: LocalizedStringKey, @ViewBuilder _ content: () -> some View)
    -> some View
  {
    VStack(alignment: .leading, spacing: 4) {
      Text(name).type(Typography.xs).foregroundStyle(Tone.mutedForeground).padding(.horizontal, 2)
        .accessibilityHidden(true)
      content()
    }
  }

  /// One of several: a quiet field with a menu of them.
  private func choice(
    _ name: LocalizedStringKey, _ all: [String], _ now: String,
    _ word: @escaping (String) -> (String, Icon), id: String, pick: @escaping (String) -> Void
  ) -> some View {
    let (text, icon) = word(now)
    return Menu {
      Picker(name, selection: .init(get: { now }, set: { if $0 != now { pick($0) } })) {
        ForEach(all, id: \.self) { one in
          let (text, icon) = word(one)
          Label { Text(text) } icon: { icon.image() }.tag(one)
        }
      }
    } label: {
      HStack(spacing: 8) {
        Glyph(icon, 16).foregroundStyle(Tone.mutedForeground)
        Text(text).type(Typography.row).lineLimit(1).foregroundStyle(Tone.foreground)
        Spacer(minLength: 0)
        Glyph(.chevronDown, 16).foregroundStyle(Tone.mutedForeground)
      }
      .padding(.horizontal, 12)
      .frame(minHeight: 44)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
    }
    .buttonStyle(.plain)
    .accessibilityLabel(name)
    .accessibilityValue(text)
    .accessibilityIdentifier("view \(id)")
  }

  private static func sorting(_ sort: String) -> (String, Icon) {
    switch sort {
    case "manual": (String(localized: "Manual"), .grip)
    case "due": (String(localized: "Date"), .calendarClock)
    case "priority": (String(localized: "Priority"), .flag)
    case "title": (String(localized: "Title"), .alphabet)
    default: (String(localized: "Last changed"), .history)
    }
  }

  private static func grouping(_ group: String) -> (String, Icon) {
    switch group {
    case "section": (String(localized: "Section"), .section)
    case "due": (String(localized: "Date"), .calendar)
    case "priority": (String(localized: "Priority"), .flag)
    case "tag": (String(localized: "Tag"), .tag)
    case "list": (String(localized: "List"), .list)
    case "changed": (String(localized: "Last changed"), .history)
    default: (String(localized: "None"), .none)
    }
  }

  private static func direction(_ sort: String, up: Bool) -> String {
    switch sort {
    case "due": up ? String(localized: "Earliest first") : String(localized: "Latest first")
    case "priority": up ? String(localized: "Highest first") : String(localized: "Lowest first")
    case "title": up ? "A→Z" : "Z→A"
    default: up ? String(localized: "Newest first") : String(localized: "Oldest first")
    }
  }

  /// Nil for one iOS has nothing to choose for: a board's.
  private static func changed(_ option: String) -> String? {
    switch option {
    case "sort": String(localized: "Sort")
    case "group": String(localized: "Group")
    case "titleLines": String(localized: "Title lines")
    case "description": String(localized: "Description")
    default: nil
    }
  }
}

/// A list's name and colour.
private struct EditList: View {
  let list: ListScreen
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var name: String
  @State private var color: String?

  init(list: ListScreen) {
    self.list = list
    _name = State(initialValue: list.name)
    _color = State(initialValue: list.color)
  }

  private var named: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(alignment: .leading, spacing: 20) {
          HStack(spacing: 10) {
            ListIconView(icon: list.icon, color: Tone.list(color), size: 22)
            TextField("Name", text: $name, prompt: .quiet("Name"))
              .type(Typography.row)
              .submitLabel(.done)
              .onSubmit { if !named.isEmpty { save() } }
              .accessibilityIdentifier("list name")
          }
          .padding(.horizontal, 14)
          .frame(minHeight: 48)
          .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
          LazyVGrid(columns: [GridItem(.adaptive(minimum: 44), spacing: 4)], spacing: 4) {
            Swatch(fill: Tone.list(nil), on: color == nil) { color = nil }
              .accessibilityLabel("No colour")
            ForEach(Tints.names, id: \.self) { value in
              Swatch(fill: Tone.list(value), on: color == value) { color = value }
                .accessibilityLabel(Words.color(value))
            }
          }
        }
        .padding(16)
      }
      .background(Tone.background)
      .navigationTitle("Edit list")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save", action: save).disabled(named.isEmpty)
        }
      }
    }
    .presentationDetents([.medium, .large])
  }

  private func save() {
    session.editList(list.id, name: named, color: color, was: list.color)
    dismiss()
  }
}

/// A colour to pick; the picked one has a ring.
struct Swatch: View {
  let fill: Color
  let on: Bool
  let pick: () -> Void

  var body: some View {
    Button(action: pick) {
      Circle().fill(fill).frame(width: 26, height: 26)
        .padding(5)
        .overlay {
          if on { Circle().strokeBorder(Tone.foreground, lineWidth: 2) }
        }
        .frame(width: 44, height: 44)
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}
