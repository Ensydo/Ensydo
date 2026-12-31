import EnsydoKit
import SwiftUI

/// The calendar's button for what it shows.
struct CalendarMenu: View {
  let hub: ScreenHub
  /// Where it can be planned: Upcoming's calendar.
  var planning: Planning?
  @State private var open = Launch.layers

  var body: some View {
    HeldMenu {
      Button { open = true } label: {
        Label { Text("Show in calendar") } icon: { Icon.view.image() }
      }
      .accessibilityIdentifier("calendar layers")
      if let planning {
        Toggle(isOn: .init(get: { planning.on }, set: { planning.turn($0) })) {
          Label { Text("plan.mode") } icon: { Icon.plan.image() }
        }
        .accessibilityIdentifier("plan mode")
      }
    } label: {
      Tool(.more)
    }
    .buttonStyle(.plain)
    .accessibilityLabel("More")
    .accessibilityIdentifier("page menu")
    // @feature:keys.calendar
    .keys([.layers]) { _, _ in open = true }
    .sheet(isPresented: $open) { CalendarLayersSheet(hub: hub).escapes() }
  }
}

/// What the calendar shows (Android's CalendarLayers): done tasks and declined events, then lists
/// with the deadlines, routines and calendars. A tap shows or hides one; held, it offers to show
/// only that, or all or none of its kind.
// @feature:calendar.layers
struct CalendarLayersSheet: View {
  @Environment(Session.self) private var session
  @State private var model: ScreenModel<CalendarLayers>

  init(hub: ScreenHub) {
    _model = State(initialValue: ScreenModel(.page(.calendarLayers), hub))
  }

  private var name: some View {
    Text("Show in calendar").type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
      .accessibilityAddTraits(.isHeader)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      HStack(spacing: 12) {
        name
        Spacer(minLength: 0)
        if let shown = model.shown.model {
          if shown.hidden > 0 {
            TextAction("Show all") { session.changeLayers(shown.showEverything) }
          } else {
            TextAction("Hide all") { session.changeLayers(shown.hideEverything) }
          }
        }
      }
      .frame(minHeight: ControlSize.control)
      if let shown = model.shown.model {
        VStack(spacing: 0) {
          turn("completed", .completed, "Completed", shown.completed, shown)
          turn("declined", .noDate, "Declined", shown.declined, shown)
        }
        ForEach(shown.groups) { group in
          VStack(alignment: .leading, spacing: 0) {
            if group.heading { heading(group) }
            ForEach(group.rows) { row($0, group) }
            if group.id == "calendars", let feeds = shown.feeds { fetched(feeds) }
          }
        }
      } else {
        ProgressView().frame(maxWidth: .infinity, minHeight: 240)
      }
    }
    .padding(.horizontal, 20)
    .padding(.top, 16)
    .padding(.bottom, 20)
    .fitted()
    .task { await model.run() }
  }

  private func turn(
    _ key: String, _ icon: Icon, _ name: LocalizedStringKey, _ on: Bool, _ shown: CalendarLayers
  ) -> some View {
    Toggle(isOn: .init(get: { on }, set: { _ in session.changeLayers(shown.turned(key)) })) {
      HStack(spacing: 12) {
        Glyph(icon, 20).foregroundStyle(Tone.foreground)
        Text(name).type(Typography.row).foregroundStyle(Tone.foreground)
      }
    }
    .frame(minHeight: 44)
    .accessibilityIdentifier("show \(key)")
  }

  private func title(_ group: CalendarLayers.Group) -> String {
    switch group.id {
    case "lists": String(localized: "Lists")
    case "habits": String(localized: "Routines")
    case "calendars": String(localized: "Calendars")
    default: group.id
    }
  }

  private func heading(_ group: CalendarLayers.Group) -> some View {
    HStack(spacing: 0) {
      Text(title(group)).type(Typography.listSection).foregroundStyle(Tone.mutedForeground)
        .accessibilityAddTraits(.isHeader)
      Spacer(minLength: 0)
      if let eye = group.eye {
        Button { session.changeLayers(eye) } label: {
          Glyph(group.allHidden ? .hidden : .seen, 18).foregroundStyle(Tone.mutedForeground)
            // Over the rows' eyes.
            .frame(width: 44, height: 44, alignment: .trailing).contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(
          group.allHidden ? "Show all \(title(group))" : "Hide all \(title(group))")
      }
    }
    .frame(minHeight: 44)
  }

  private func name(_ row: CalendarLayers.Row) -> String {
    if let name = row.name { return name.isEmpty ? String(localized: "Untitled") : name }
    return switch row.mark {
    case .area(_, _, let shared, _): String(localized: shared ? "Shared with you" : "Personal")
    case .deadlines: String(localized: "Deadlines")
    case .list: String(localized: "Inbox")
    default: String(localized: "Untitled")
    }
  }

  private func row(_ row: CalendarLayers.Row, _ group: CalendarLayers.Group) -> some View {
    let ink = row.shown ? Tone.foreground : Tone.mutedForeground
    let area = if case .area = row.mark { true } else { false }
    return Button { session.changeLayers(row.toggle) } label: {
      HStack(spacing: 12) {
        mark(row)
        Text(name(row)).type(area ? Typography.rowMedium : Typography.row).foregroundStyle(ink)
          .lineLimit(2).multilineTextAlignment(.leading)
        Spacer(minLength: 0)
        Glyph(row.shown ? .seen : .hidden, 18).foregroundStyle(ink)
      }
      .padding(.leading, row.nested ? 12 : 0)
      .padding(.vertical, 4)
      .frame(minHeight: 44)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .contextMenu {
      if let only = row.only {
        Button("Show only this") { session.changeLayers(only) }
        Button("Show all \(title(group))") { session.changeLayers(group.showAll) }
        Button("Hide all \(title(group))") { session.changeLayers(group.hideAll) }
      }
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(name(row))
    .accessibilityValue(row.shown ? "Shown" : "Hidden")
    .accessibilityAddTraits([.isButton, .isToggle])
    .accessibilityAction { session.changeLayers(row.toggle) }
    .accessibilityActions {
      if let only = row.only {
        Button("Show only this") { session.changeLayers(only) }
        Button("Show all \(title(group))") { session.changeLayers(group.showAll) }
        Button("Hide all \(title(group))") { session.changeLayers(group.hideAll) }
      }
    }
    .accessibilityIdentifier("layer \(row.key)")
  }

  @ViewBuilder private func mark(_ row: CalendarLayers.Row) -> some View {
    let quiet = row.shown ? nil : Tone.mutedForeground
    Group {
      switch row.mark {
      case .list(let icon, let color, let inbox):
        ListIconView(icon: icon, color: quiet ?? Tone.list(color, inbox: inbox), size: 20)
      case .area(let icon?, let color, _, legacy: true):
        ListIconView(icon: icon, color: quiet ?? Tone.list(color), size: 20)
      case .area(let icon?, let color, _, legacy: false): AreaMark(icon: icon, color: color)
      case .deadlines: Glyph(.deadline, 20).foregroundStyle(quiet ?? Tone.destructive)
      case .routine(let icon, let color):
        ListIconView(icon: icon, color: quiet ?? RoutineInk(color).icon, size: 20)
      case .calendar(let color):
        Circle().fill(quiet ?? Tints.color(color ?? "blue")).frame(width: 10, height: 10)
          .frame(width: 20)
      case .area, .other: EmptyView()
      }
    }
    .opacity(row.shown ? 1 : 0.4)
    .accessibilityHidden(true)
  }

  @ViewBuilder private func fetched(_ feeds: CalendarLayers.Feeds) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(
        feeds.refreshing
          ? String(localized: "Updating…")
          : String(localized: "Updated \(Words.ago(feeds.updatedAgo))")
      )
      .foregroundStyle(Tone.mutedForeground)
      if !feeds.failed.isEmpty {
        Text("Couldn’t update \(feeds.failed.formatted(.list(type: .and)))")
          .foregroundStyle(Tone.destructive)
      }
    }
    .type(Typography.meta)
    .padding(.vertical, 8)
  }
}
