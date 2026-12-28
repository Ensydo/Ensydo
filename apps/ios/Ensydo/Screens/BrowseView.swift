import EnsydoKit
import SwiftUI

private struct AreaAsk {
  let id: String
  let name: String
  let inside: String
  let delete: Bool
}

/// Every place there is: the account, the pages and the lists in their areas.
struct BrowseView: View {
  @Environment(Session.self) private var session
  @State private var adding = Launch.newList
  @State private var addingArea = false
  @State private var editing: Browse.Place?
  /// Whether an area's lists go along: asked before it's archived or deleted.
  @State private var asked: AreaAsk?
  @State private var asking = false
  @State private var account = Launch.settings != nil
  @Environment(Ways.self) private var ways

  var body: some View {
    List {
      if let browse = session.browse.shown.model {
        head(browse)
        search
        if let inbox = browse.inbox {
          row(inbox.name, count: inbox.count) {
            ListIconView(icon: inbox.icon, color: Tone.inbox, size: 20)
          } action: {
            ways.tab = .inbox
          }
          .padding(.top, 8)
          .pageRow()
        }
        ForEach(browse.smart) { smart in
          if let (at, title, icon) = Self.page(smart.view) {
            row(title, count: smart.count) {
              Glyph(icon, 20).foregroundStyle(Tone.mutedForeground)
            } action: {
              ways.tab = at
            }
            .pageRow()
          }
        }
        if let mine = browse.smart.first(where: { $0.view == "assigned" }) {
          row(String(localized: "Assigned to me"), count: mine.count) {
            Glyph(.assigned, 20).foregroundStyle(Tone.mutedForeground)
          } action: {
            ways.open(.assigned)
          }
          .accessibilityIdentifier("assigned")
          .pageRow()
        }
        row(String(localized: "Routines")) {
          Glyph(.routines, 20).foregroundStyle(Tone.mutedForeground)
        } action: {
          ways.tab = .routines
        }
        .accessibilityIdentifier("routines")
        .pageRow()
        if !browse.filters.isEmpty { filters(browse.filters) }
        ForEach(Array(browse.areas.enumerated()), id: \.offset) { _, area in
          let named = browse.headings || area.shared
          if named { heading(area) }
          ForEach(area.lists) { list(under: named, $0) }
        }
        row(String(localized: "New list")) {
          Glyph(.add, 20).foregroundStyle(Tone.mutedForeground)
        } action: {
          adding = true
        }
        .accessibilityIdentifier("new list")
        .padding(.top, 14)
        .pageRow()
        row(String(localized: "New area")) {
          Glyph(.area, 20).foregroundStyle(Tone.mutedForeground)
        } action: {
          addingArea = true
        }
        .accessibilityIdentifier("new area")
        .pageRow()
        past(String(localized: "Completed"), .completed, .completed)
        past(String(localized: "Archived lists"), .archive, .archive)
        past(String(localized: "Trash"), .trash, .trash).padding(.bottom, 24)
      }
    }
    .page()
    .animation(.snappy, value: session.browse.shown.model)
    .titled(String(localized: "Browse"))
    .sheet(isPresented: $account) { AccountView().says() }
    .sheet(isPresented: $adding) {
      ListForm(new: session.browse.shown.model?.freshColor) { ways.open(.list($0)) }.says()
    }
    .sheet(isPresented: $addingArea) {
      ListForm(new: nil, area: true) { ways.open(.list($0)) }.says()
    }
    .sheet(item: $editing) { ListForm(area: $0).says() }
    .alert(
      asked?.delete == true
        ? "Delete “\(askedName)”?" : "Archive “\(askedName)”?",
      isPresented: $asking, presenting: asked
    ) { ask in
      Button("Keep them") { put(ask, withLists: false) }
      if ask.delete {
        Button("Delete them too", role: .destructive) { put(ask, withLists: true) }
      } else {
        Button("Archive them too") { put(ask, withLists: true) }
      }
      Button("Cancel", role: .cancel) {}
    } message: { ask in
      if ask.delete {
        Text(
          "Lists inside: \(ask.inside). Delete them too, or keep them? Kept lists move to your first area."
        )
      } else {
        Text(
          "Lists inside: \(ask.inside). Archive them too, or keep them? Kept lists move to your first area."
        )
      }
    }
  }

  private var askedName: String { asked?.name ?? "" }

  /// The tab a smart view has here; one without a page on iOS yet isn't offered.
  private static func page(_ view: String) -> (MainTab, String, Icon)? {
    switch view {
    case "today": (.today, String(localized: "Today"), .calendarCheck)
    case "upcoming": (.upcoming, String(localized: "Upcoming"), .calendarRange)
    default: nil
    }
  }

  /// What's done or put away, quiet at the end.
  private func past(_ name: String, _ icon: Icon, _ place: Place) -> some View {
    row(name, quiet: true) {
      Glyph(icon, 20).foregroundStyle(Tone.mutedForeground)
    } action: {
      ways.open(place)
    }
    .accessibilityIdentifier("place \(icon)")
    .pageRow()
  }

  private func head(_ browse: Browse) -> some View {
    HStack(spacing: 0) {
      Button {
        account = true
      } label: {
        HStack(spacing: 10) {
          Face(avatar: browse.me, size: 28)
          Text(session.server == nil ? String(localized: "On this phone only") : session.email ?? String(localized: "Account"))
            .type(Typography.rowSemibold).foregroundStyle(Tone.foreground).lineLimit(1)
          Glyph(.chevronDown, 14).foregroundStyle(Tone.mutedForeground)
          Spacer(minLength: 0)
        }
        .frame(minHeight: 48)
        .contentShape(.rect)
      }
      .accessibilityIdentifier("account")
      Button {
        ways.open(.reminders)
      } label: {
        Glyph(.bell, 20).foregroundStyle(Tone.mutedForeground)
          .frame(width: 44, height: 48).contentShape(.rect)
      }
      .accessibilityLabel("Reminders")
      .accessibilityIdentifier("reminders")
    }
    .buttonStyle(.plain)
    .padding(.leading, 16)
    .padding(.trailing, 4)
    .padding(.top, 12)
    .pageRow()
  }

  /// Looks like a field and opens the page that has it.
  private var search: some View {
    Button { ways.open(.search) } label: {
      HStack(spacing: 8) {
        Glyph(.search, 18)
        Text("Search").type(Typography.row)
        Spacer(minLength: 0)
      }
      .foregroundStyle(Tone.mutedForeground)
      .padding(.horizontal, 12)
      .frame(minHeight: 44)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.item, style: .continuous))
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("search")
    .padding(.horizontal, 12)
    .padding(.top, 4)
    .pageRow()
  }

  /// The saved filters, a page each.
  @ViewBuilder private func filters(_ all: [Browse.Filter]) -> some View {
    Text("Filters").type(Typography.label).foregroundStyle(Tone.mutedForeground)
      .frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityAddTraits(.isHeader)
      .padding(.horizontal, 22).padding(.top, 14).padding(.bottom, 4)
      .pageRow()
    ForEach(all) { filter in
      row(Self.named(filter.name)) {
        ListIconView(icon: filter.icon, color: Tone.mutedForeground, size: 20)
      } action: {
        ways.open(.filter(filter))
      }
      .accessibilityIdentifier("filter \(filter.name)")
      .pageRow()
    }
  }

  private static func named(_ name: String) -> String {
    name.isEmpty ? String(localized: "Untitled") : name
  }

  @ViewBuilder private func heading(_ area: Browse.Area) -> some View {
    let name = HStack(spacing: 12) {
      if area.legacy, let place = area.place {
        ListIconView(icon: place.icon, color: Tone.list(place.color), size: 18)
      } else {
        AreaMark(icon: area.icon, color: area.color)
      }
      Text(
        area.name.map(Self.named)
          ?? String(localized: area.shared ? "Shared with you" : "Personal")
      )
      .type(Typography.rowSemibold).foregroundStyle(Tone.foreground).lineLimit(1)
      if area.id != nil {
        Glyph(.chevronRight, 14).foregroundStyle(Tone.subtleForeground).accessibilityHidden(true)
      }
      Spacer(minLength: 0)
    }
    .frame(minHeight: 44)
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
    HStack(spacing: 0) {
      if let place = area.place {
        Button { ways.open(.list(place)) } label: { name }
          .buttonStyle(.plain)
          .accessibilityIdentifier("area \(place.name)")
        Menu { items(area, place) } label: {
          Glyph(.more, 16).foregroundStyle(Tone.subtleForeground)
            .frame(width: 44, height: 44).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .padding(.trailing, -14)
        .accessibilityLabel("Area menu")
        .accessibilityIdentifier("area menu \(place.name)")
      } else {
        name
      }
    }
    .padding(.top, 10)
    .padding(.horizontal, 22)
    .pageRow()
  }

  @ViewBuilder private func items(_ area: Browse.Area, _ place: Browse.Place) -> some View {
    Button { editing = place } label: { Label { Text(area.legacy ? "Edit list" : "Edit area") } icon: { Icon.edit.image() } }
    if let at = area.movable {
      if at.at > 0 {
        Button("Move up", systemImage: "arrow.up") { session.moveArea(place.id, to: at.at - 1) }
      }
      if !at.last {
        Button("Move down", systemImage: "arrow.down") { session.moveArea(place.id, to: at.at + 1) }
      }
    }
    if area.mine == true {
      Button { put(area, place, delete: false) } label: {
        Label { Text("Archive") } icon: { Icon.archive.image() }
      }
      Button(role: .destructive) { put(area, place, delete: true) } label: {
        Label { Text("Delete") } icon: { Icon.trash.image() }
      }
    }
  }

  /// At once when it's empty; its lists go along only when the user says so.
  private func put(_ area: Browse.Area, _ place: Browse.Place, delete: Bool) {
    let inside = (area.inside ?? []).map(Self.named)
    let ask = AreaAsk(
      id: place.id, name: Self.named(place.name), inside: inside.joined(separator: ", "),
      delete: delete)
    if inside.isEmpty { return put(ask, withLists: false) }
    asked = ask
    asking = true
  }

  private func put(_ ask: AreaAsk, withLists: Bool) {
    if ask.delete {
      session.trashList(ask.id, withLists: withLists)
    } else {
      session.archiveList(ask.id, withLists: withLists)
    }
  }

  private func list(under area: Bool, _ place: Browse.Place) -> some View {
    row(place.name, count: place.count, indent: area ? 32 : 0) {
      ListIconView(icon: place.icon, color: Tone.list(place.color), size: 20)
    } action: {
      ways.open(.list(place))
    }
    .accessibilityIdentifier("list \(place.name)")
    .pageRow()
  }

  /// Counts can be switched off in Settings.
  private var counts: Bool { session.settings.shown.model?.prefs.showCounts ?? true }

  private func row(
    _ name: String, count: Browse.Count? = nil, indent: CGFloat = 0, quiet: Bool = false,
    @ViewBuilder mark: () -> some View, action: @escaping () -> Void
  ) -> some View {
    let mark = mark()
    return Button(action: action) {
      HStack(spacing: 12) {
        mark
        Text(name).type(Typography.row)
          .foregroundStyle(quiet ? Tone.mutedForeground : Tone.foreground).lineLimit(1)
        Spacer(minLength: 0)
        if counts, let count, count.late > 0 {
          Text("\(count.late)").type(Typography.countLate).foregroundStyle(Tone.destructive)
            .accessibilityLabel("\(count.late) overdue")
        }
        if counts, let count, count.today > 0 {
          Text("\(count.today)").type(Typography.count).foregroundStyle(Tone.mutedForeground)
            .accessibilityLabel("\(count.today) today")
        }
      }
      .padding(.leading, 12 + indent)
      .padding(.trailing, 12)
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(PlaceStyle())
    .padding(.horizontal, 10)
  }

  /// Lit while it's pressed.
  private struct PlaceStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
      configuration.label.background(
        configuration.isPressed ? Tone.fillQuiet : .clear,
        in: .rect(cornerRadius: Corner.item, style: .continuous))
    }
  }
}
