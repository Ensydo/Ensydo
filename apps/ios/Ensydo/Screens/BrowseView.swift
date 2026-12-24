import EnsydoKit
import SwiftUI

/// Every place there is: the account, the pages and the lists in their areas.
struct BrowseView: View {
  @Environment(Session.self) private var session
  @State private var adding = Launch.newList
  @State private var account = Launch.settings != nil
  @Binding var tab: MainTab
  @Binding var path: [Place]

  var body: some View {
    List {
      if let browse = session.browse.shown.model {
        head(browse)
        if let inbox = browse.inbox {
          row(inbox.name, count: inbox.count) {
            ListIconView(icon: inbox.icon, color: Tone.inbox, size: 20)
          } action: {
            tab = .inbox
          }
          .padding(.top, 8)
          .pageRow()
        }
        ForEach(browse.smart) { smart in
          if let (at, title, icon) = Self.page(smart.view) {
            row(title, count: smart.count) {
              Glyph(icon, 20).foregroundStyle(Tone.mutedForeground)
            } action: {
              tab = at
            }
            .pageRow()
          }
        }
        row(String(localized: "Routines")) {
          Glyph(.routines, 20).foregroundStyle(Tone.mutedForeground)
        } action: {
          path.append(.routines)
        }
        .accessibilityIdentifier("routines")
        .pageRow()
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
        past(String(localized: "Completed"), .completed, .completed)
        past(String(localized: "Archived lists"), .archive, .archive)
        past(String(localized: "Trash"), .trash, .trash).padding(.bottom, 24)
      }
    }
    .page()
    .animation(.snappy, value: session.browse.shown.model)
    .titled(String(localized: "Browse"), root: true)
    .sheet(isPresented: $account) { AccountView().says() }
    .sheet(isPresented: $adding) {
      ListForm(new: session.browse.shown.model?.freshColor) { path.append(.list($0)) }.says()
    }
  }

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
      path.append(place)
    }
    .accessibilityIdentifier("place \(icon)")
    .pageRow()
  }

  private func head(_ browse: Browse) -> some View {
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
    .buttonStyle(.plain)
    .accessibilityIdentifier("account")
    .padding(.horizontal, 16)
    .padding(.top, 12)
    .pageRow()
  }

  private func heading(_ area: Browse.Area) -> some View {
    HStack(spacing: 12) {
      AreaMark(icon: area.icon, color: area.color)
      Text(area.name ?? String(localized: area.shared ? "Shared with you" : "Personal"))
        .type(Typography.rowSemibold).foregroundStyle(Tone.foreground).lineLimit(1)
      Spacer(minLength: 0)
    }
    .frame(minHeight: 36)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isHeader)
    .padding(.top, 14)
    .padding(.horizontal, 22)
    .pageRow()
  }

  private func list(under area: Bool, _ place: Browse.Place) -> some View {
    row(place.name, count: place.count, indent: area ? 32 : 0) {
      ListIconView(icon: place.icon, color: Tone.list(place.color), size: 20)
    } action: {
      path.append(.list(place))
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
