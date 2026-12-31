import EnsydoKit
import SwiftUI

/// Beside a list's name: how it's shown, and what can be done with it.
struct ListTools: View {
  let page: Listing<ListScreen>
  let list: ListScreen
  @Binding var finding: Bool
  /// Leaves its page.
  let close: () -> Void
  /// Opens its copy, once it's made.
  let show: (Browse.Place) -> Void
  @Environment(Session.self) private var session
  @Environment(Picking.self) private var picking: Picking?
  @State private var viewing = Launch.view
  @State private var editing = Launch.edit
  @State private var sharing = Launch.share
  @State private var asking: MoveTarget?
  @State private var confirming = false
  @State private var adding = false
  @State private var routine = false
  @State private var section = ""
  @State private var exported: Export?
  @State private var saving = false
  @State private var exportFailed = false

  private var name: String { list.name.isEmpty ? String(localized: "Untitled") : list.name }

  var body: some View {
    let _ = Stir.look()
    Group {
      if list.area != true {
        HeldMenu { items } label: { Tool(.more) }
          .buttonStyle(.plain)
          .accessibilityLabel("More")
          .accessibilityIdentifier("list menu")
          .viewCard(of: page, open: $viewing)
      } else {
        PageMenu(
          page: page, finding: $finding, selects: false, finds: !list.isBoard, viewing: Launch.view)
      }
    }
    .stirsRows {
      if let last = list.parts.flatMap(\.rows).last { session.pin([last.id]) }
    }
    // @feature:keys.layout
    .keys(keys) { act, _ in
      if act == .filter {
        withAnimation(.snappy) { finding = true }
      } else {
        session.setLayout(list.id, to: act == .boardLayout ? "board" : "list")
      }
    }
    .sheet(isPresented: $editing) { ListForm(list).says() }
    .sheet(isPresented: $sharing) {
      ShareSheet(list: list.id, name: list.name, session: session, left: close).says()
        .tint(Tone.primaryText)
    }
    .sheet(isPresented: $routine) {
      RoutineEditorSheet(session: session, list: list.id).says().tint(Tone.primaryText)
    }
    .fileMover(isPresented: $saving, file: exported?.url) { result in
      exportFailed = (try? result.get()) == nil
      forget()
    } onCancellation: {
      forget()
    }
    .alert("The export didn’t work.", isPresented: $exportFailed) {}
    .unsaved(adding)
    .alert("New section", isPresented: $adding) {
      TextField("Section name", text: $section)
      Button("Add") {
        let name = section.trimmingCharacters(in: .whitespacesAndNewlines)
        if !name.isEmpty { session.addSection(to: list.id, name: name) }
      }
      Button("Cancel", role: .cancel) {}
    }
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

  /// A notebook is always a list. An area's filter is its `PageMenu`'s.
  private var keys: Set<KeyAct> {
    let layouts: Set<KeyAct> = list.isNotebook ? [] : [.listLayout, .boardLayout]
    return list.area == true ? layouts : layouts.union([.filter])
  }

  /// Makes the file, then asks where it goes.
  private func save(as kind: String) {
    Task {
      forget()
      exported = await session.exportList(list.id, as: kind)
      saving = exported != nil
      exportFailed = exported == nil
    }
  }

  private func forget() {
    if let exported { session.drop(exported) }
    exported = nil
  }

  private func area(_ name: String?) -> String {
    if let name, !name.isEmpty { name } else { String(localized: "Untitled") }
  }

  @ViewBuilder private var items: some View {
    ViewItem(open: $viewing)
    FindButton(finding: $finding)
    if let picking, list.parts.contains(where: { !$0.rows.isEmpty }) {
      SelectButton(picking: picking)
    }
    if !list.inbox {
      Button { editing = true } label: { label("Edit list", .edit) }
      // Without an account there's nobody to share it with.
      if session.server != nil, !list.archived {
        Button { sharing = true } label: { label("Share", .share) }
          .accessibilityIdentifier("share list")
      }
      if session.server != nil {
        Button {
          Task { if let url = await session.link(toList: list.id) { UIPasteboard.general.url = url } }
        } label: {
          label("Copy link", .link)
        }
      }
    }
    // @feature:lists.notifications
    if let level = list.notify {
      Picker(selection: .init(get: { level }, set: { session.notify(ofList: list.id, $0) })) {
        Text("As in Settings").tag("default")
        Text("All activity").tag("all")
        Text("Only what concerns me").tag("mine")
        Text("Off").tag("off")
      } label: {
        label("Notifications", .bell)
      }
      .pickerStyle(.menu)
    }
    if list.canAddSection {
      if !list.isNotebook {
        Button {
          section = ""
          adding = true
        } label: {
          label("Add section", .section)
        }
      }
      Button { routine = true } label: { label("New routine", .routines) }
    }
    if let areas = list.moveTargets, !areas.isEmpty {
      HeldMenu {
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
    // @feature:settings.templates
    Button { session.saveTemplate(list, name: name, look: page.look) } label: {
      label("Save as template", .template)
    }
    // @feature:lists.export
    HeldMenu {
      Button("Export as JSON") { save(as: "json") }
      Button("Export as CSV") { save(as: "csv") }
    } label: {
      label("export.action", .imports)
    }
    if !list.inbox, list.member != true {
      Button {
        session.archiveList(list.id, !list.archived)
        if !list.archived { close() }
      } label: {
        label(list.archived ? "Take out of the archive" : "Archive", .archive)
      }
      Button(role: .destructive) {
        session.trashList(list.id)
        close()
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
/// One of a page's buttons.
struct Tool: View {
  let icon: Icon
  init(_ icon: Icon) { self.icon = icon }

  var body: some View {
    Glyph(icon, 20).frame(width: 44, height: 44).contentShape(.rect)
  }
}

/// In a page's menu: opens how it's shown.
struct ViewItem: View {
  @Binding var open: Bool

  var body: some View {
    Button { open = true } label: {
      Label { Text("View options") } icon: { Icon.view.image() }
    }
    .accessibilityIdentifier("view options")
  }
}

extension View {
  /// How the page is shown, over the button of its menu.
  func viewCard(of page: Listing<some Viewed>, open: Binding<Bool>) -> some View {
    modifier(ViewCardOver(page: page, open: open))
  }
}

private struct ViewCardOver<Model: Viewed>: ViewModifier {
  let page: Listing<Model>
  @Binding var open: Bool
  /// The page's: inside a popover it's always compact.
  @Environment(\.horizontalSizeClass) private var room

  func body(content: Content) -> some View {
    content.popover(isPresented: $open, arrowEdge: .top) {
      ViewCard(page: page, wide: room == .regular).presentationCompactAdaptation(.popover)
    }
  }
}

/// How a page is shown.
private struct ViewCard<Model: Viewed>: View {
  let page: Listing<Model>
  /// There's room for several columns, so they have a width to choose.
  let wide: Bool
  @State private var more = false
  @Environment(Session.self) private var session

  private var list: ListScreen? { page.shown.model as? ListScreen }
  /// Its columns are the lists, without what's done.
  private var areaBoard: Bool { list?.area == true && list?.isBoard == true }

  var body: some View {
    if let o = page.options {
      // Scrolls where large text or a phone on its side leaves no room for it all.
      ScrollView { card(o) }.scrollBounceBehavior(.basedOnSize).frame(width: 320)
    }
  }

  private func card(_ o: ListOptions) -> some View {
    VStack(alignment: .leading, spacing: 12) {
      if let list {
        field("Layout") {
          Picker(
            "Layout",
            selection: .init(
              get: { list.shape }, set: { session.setLayout(list.id, to: $0) })
          ) {
            Text("List").tag("list")
            Text("Board").tag("board")
            if list.area != true { Text("Notebook").tag("notebook") }
          }
          .pickerStyle(.segmented)
        }
      } else if page.boards != nil {
        field("Layout") {
          Picker("Layout", selection: Bindable(page).isBoard) {
            Text("List").tag(false)
            Text("Board").tag(true)
          }
          .pickerStyle(.segmented)
        }
      }
      if page.isBoard || list?.isBoard == true {
        Toggle(
          "Cards", isOn: .init(get: { o.cards }, set: { page.choose("cards", .bool($0)) })
        )
        .type(Typography.row)
        .padding(.horizontal, 2)
      }
      field("Sort") {
        ViewThatFits(in: .horizontal) {
          HStack(spacing: 6) { sorting(o) }
          VStack(spacing: 6) { sorting(o) }
        }
      }
      if !o.groupings.isEmpty, !areaBoard {
        field("Group") {
          choice("Group", o.groupings, o.group, Self.grouping, id: "group") {
            page.choose("group", .string($0))
          }
        }
      }
      if Model.self == Today.self, !page.isBoard {
        field("Overdue") {
          choice(
            "Overdue", OverduePlace.allCases.map(\.rawValue), o.overdue.rawValue, Self.overdue,
            id: "overdue"
          ) { page.choose("overdue", $0 == OverduePlace.default.rawValue ? nil : .string($0)) }
        }
      }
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
        }
        // A saved filter can choose finished tasks itself.
        if (page.shown.model as? Gathered)?.offersDone != false, !areaBoard {
          Toggle("Show completed", isOn: Bindable(page).showsDone).type(Typography.row)
            .padding(.horizontal, 2)
          // @feature:views.completed-toggle
          if page.showsDone {
            Toggle("Leave them in their places", isOn: Bindable(page).placesDone)
              .type(Typography.row)
              .padding(.horizontal, 2)
          }
        }
        if wide, page.isBoard || list?.isBoard == true { columnWidth(o) }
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

  // @feature:board.column-width
  /// The columns behind the card move with it; it's kept when the finger lifts.
  private func columnWidth(_ o: ListOptions) -> some View {
    let width = page.columnWidth(o)
    let range = ListLook.columnWidths
    let step = 8
    return field("Column width") {
      Slider(
        value: .init(get: { Double(width) }, set: { page.dragColumnWidth(Int($0)) }),
        in: Double(range.lowerBound)...Double(range.upperBound), step: Double(step)
      ) {
        Text("Column width")
      } onEditingChanged: {
        if !$0 { page.keepColumnWidth() }
      }
      .frame(minHeight: 44)
      .padding(.horizontal, 2)
      .accessibilityValue(Text(verbatim: "\(width)"))
      .accessibilityAdjustableAction { way in
        page.dragColumnWidth(width + (way == .increment ? 5 : -5) * step)
        page.keepColumnWidth()
      }
      .accessibilityIdentifier("column width")
    }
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
    return HeldMenu {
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

  private static func overdue(_ place: String) -> (String, Icon) {
    switch OverduePlace(rawValue: place) {
    case .top: (String(localized: "Top, above routines"), .ascending)
    case .bottom: (String(localized: "Bottom"), .descending)
    default: (String(localized: "After routines"), .rows)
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

  /// Nil for one iOS has nothing to choose for.
  private static func changed(_ option: String) -> String? {
    switch option {
    case "sort": String(localized: "Sort")
    case "group": String(localized: "Group")
    case "titleLines": String(localized: "Title lines")
    case "columnWidth": String(localized: "Column width")
    case "description": String(localized: "Description")
    default: nil
    }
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
