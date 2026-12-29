import EnsydoKit
import SwiftUI

/// Calendars by link, and the hours the days are planned in.
struct CalendarSettings: View {
  let settings: Settings?
  @State private var model: ScreenModel<WebCalendars>
  @Environment(Session.self) private var session
  @State private var adding = false
  @State private var opened: Opened?

  private struct Opened: Identifiable { let id: String }

  init(settings: Settings?, hub: ScreenHub) {
    self.settings = settings
    _model = State(initialValue: ScreenModel(.page(.calendars), hub))
  }

  var body: some View {
    List {
      if let shown = model.shown.model {
        SettingsGroup(
          hint:
            "This app fetches calendars straight from where they’re hosted: they don’t pass through the Ensydo server."
        ) {
          if shown.calendars.isEmpty {
            Text("No calendars yet.").type(Typography.body).foregroundStyle(Tone.mutedForeground)
          }
          ForEach(shown.calendars) { calendar in
            Button { opened = .init(id: calendar.id) } label: { CalendarLine(calendar: calendar, choices: shown.notifyChoices) }
              .buttonStyle(.plain)
              .accessibilityIdentifier("calendar \(calendar.name)")
          }
          Button { adding = true } label: { SettingsLabel("Add calendar", .add) }
            .accessibilityIdentifier("add calendar")
          if shown.calendars.contains(where: { !$0.hidden }) {
            Button { session.refresh() } label: { SettingsLabel("Refresh calendars", .repeats) }
              .disabled(shown.refreshing)
              .accessibilityIdentifier("refresh calendars")
          }
        }
        // With them, not before: they'd push the hours down under a finger.
        if let settings { PlanningHours(settings: settings) }
      }
    }
    .settingsList()
    .task { await model.run() }
    .onChange(of: model.shown.model == nil, initial: true) {
      // `Launch.calendar`, the first time only: the account keeps it.
      guard let link = Launch.calendar, let shown = model.shown.model, shown.calendars.isEmpty
      else { return }
      session.addCalendar(link, name: "", color: shown.freshColor)
    }
    .sheet(isPresented: $adding) { AddCalendar(model: model).says() }
    .sheet(item: $opened) { EditCalendar(id: $0.id, model: model).says() }
  }
}

/// Its colour, name, and how fetching it went.
private struct CalendarLine: View {
  let calendar: WebCalendars.One
  let choices: [WebCalendars.Choice]

  /// When its events notify, if they do.
  private var notifies: String? {
    guard calendar.notify != "off", calendar.error == nil || calendar.loading else { return nil }
    return choices.first { $0.value == calendar.notify }.map(Words.calendarNotify)
  }

  var body: some View {
    HStack(spacing: 12) {
      Circle().fill(Tints.color(calendar.color)).frame(width: 10, height: 10).frame(minWidth: 22)
        .opacity(calendar.hidden ? 0.4 : 1)
      VStack(alignment: .leading, spacing: 0) {
        Text(verbatim: calendar.name).type(Typography.row).lineLimit(1)
          .foregroundStyle(calendar.hidden ? Tone.mutedForeground : Tone.foreground)
        HStack(spacing: 6) {
          Text(Self.status(calendar))
            .foregroundStyle(
              calendar.error != nil && !calendar.loading ? Tone.destructive : Tone.mutedForeground)
          if let notifies {
            Glyph(.bell, 12).foregroundStyle(Tone.mutedForeground).accessibilityHidden(true)
            Text(notifies).foregroundStyle(Tone.mutedForeground).lineLimit(1)
          }
        }
        .type(Typography.meta)
      }
      Spacer(minLength: 0)
      Glyph(.chevronRight, 16).foregroundStyle(Tone.mutedForeground)
        .flipsForRightToLeftLayoutDirection(true)
        .accessibilityHidden(true)
    }
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
  }

  static func status(_ calendar: WebCalendars.One) -> String {
    if calendar.loading { return String(localized: "Updating…") }
    if let error = calendar.error { return Words.calendarError(error) }
    if calendar.fetchedAt == nil { return String(localized: "Not fetched yet") }
    return String(localized: "Updated \(Words.ago(calendar.updatedAgo))")
  }
}

/// The colours a calendar can have.
private struct CalendarColors: View {
  let color: String
  let pick: (String) -> Void

  var body: some View {
    SettingsGroup("Colour") {
      LazyVGrid(columns: [GridItem(.adaptive(minimum: 44), spacing: 4)], spacing: 4) {
        ForEach(Tints.names, id: \.self) { value in
          Swatch(fill: Tints.color(value), on: color == value) { pick(value) }
            .accessibilityLabel(Words.color(value))
        }
      }
    }
  }
}

/// The field for a link, and what trying it came to.
private struct LinkField: View {
  @Binding var link: String
  let check: WebCalendars.Check?
  let submit: () -> Void

  /// What it came to, for the eye and for VoiceOver.
  private var said: String? {
    guard let check else { return nil }
    return check.checking
      ? String(localized: "Checking…") : check.error.map(Words.calendarError)
  }

  var body: some View {
    SettingsGroup(
      "Calendar link (ICS)",
      hint:
        "Google: Settings › your calendar › Secret address in iCal format. Outlook: Settings › Calendar › Shared calendars › Publish, ICS link. iCloud: Calendar Information › Public Calendar."
    ) {
      TextField("Calendar link (ICS)", text: $link, prompt: .quiet("https://"))
        .keyboardType(.URL)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .submitLabel(.done)
        .onSubmit(submit)
        .accessibilityIdentifier("calendar link")
        .onChange(of: said) { if let said { AccessibilityNotification.Announcement(said).post() } }
      if check?.checking == true {
        HStack(spacing: 8) {
          ProgressView()
          Text("Checking…").type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        }
      } else if let error = check?.error {
        Text(Words.calendarError(error)).type(Typography.meta).foregroundStyle(Tone.destructive)
          .accessibilityIdentifier("calendar link problem")
      }
    }
  }
}

// @feature:calendars.add-ics
private struct AddCalendar: View {
  let model: ScreenModel<WebCalendars>
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var link = ""
  @State private var name = ""
  /// nil: the core's proposal.
  @State private var color: String?

  private var check: WebCalendars.Check? {
    model.shown.model?.check.flatMap { $0.id == nil ? $0 : nil }
  }
  private var ready: Bool { !link.allSatisfy(\.isWhitespace) && check?.checking != true }
  private var picked: String { color ?? model.shown.model?.freshColor ?? "blue" }

  var body: some View {
    NavigationStack {
      List {
        LinkField(link: $link, check: check, submit: add)
        SettingsGroup("Name", hint: "Left empty, it’s called what the calendar calls itself.") {
          TextField("Name", text: $name, prompt: .quiet("Name"))
            .submitLabel(.done)
            .accessibilityIdentifier("calendar name")
        }
        CalendarColors(color: picked) { color = $0 }
      }
      .settingsList()
      .navigationTitle("Add calendar")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Add", action: add).disabled(!ready)
        }
      }
    }
    .onChange(of: check?.done == true) { _, done in if done { dismiss() } }
    .unsaved(!(link + name).allSatisfy(\.isWhitespace))
    // An answer still on its way adds nothing then.
    .onDisappear { session.forgetCalendarCheck() }
  }

  private func add() {
    guard ready else { return }
    session.addCalendar(
      link.trimmingCharacters(in: .whitespacesAndNewlines),
      name: name.trimmingCharacters(in: .whitespacesAndNewlines), color: picked)
  }
}

// @feature:calendars.manage
private struct EditCalendar: View {
  let id: String
  let model: ScreenModel<WebCalendars>
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  /// The name it had here at first, or was last given here: only another one is written, so that
  /// closing the sheet doesn't undo a name from another device.
  @State private var sent = ""
  @State private var removed = false

  private var calendar: WebCalendars.One? { model.shown.model?.calendars.first { $0.id == id } }

  var body: some View {
    NavigationStack {
      List { if let calendar, let shown = model.shown.model { rows(calendar, shown) } }
        .settingsList()
        .navigationTitle(Text(verbatim: calendar?.name ?? ""))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
        }
    }
    .onAppear {
      name = calendar?.name ?? ""
      sent = name
    }
    .unsaved(!removed && ![sent, ""].contains(name.trimmingCharacters(in: .whitespacesAndNewlines)))
    .onDisappear(perform: rename)
    // Removed on another device meanwhile.
    .onChange(of: calendar == nil) { _, gone in if gone { dismiss() } }
  }

  @ViewBuilder private func rows(_ calendar: WebCalendars.One, _ shown: WebCalendars) -> some View {
    SettingsGroup("Name") {
      TextField("Name", text: $name, prompt: .quiet("Name"))
        .submitLabel(.done)
        .onSubmit(rename)
        .accessibilityIdentifier("calendar name")
    }
    CalendarColors(color: calendar.color) { change(.color($0)) }
    SettingsGroup {
      Toggle("Show", isOn: Binding { !calendar.hidden } set: { change(.shown($0)) })
        .tint(Tone.primary)
      Toggle(
        "In Today and Upcoming", isOn: Binding { calendar.inToday } set: { change(.inToday($0)) }
      )
      .tint(Tone.primary)
      .disabled(calendar.hidden)
    }
    // @feature:calendars.notifications
    SettingsGroup {
      Picker("Notifications", selection: Binding { calendar.notify } set: { change(.notify($0)) }) {
        ForEach(shown.notifyChoices) { Text(Words.calendarNotify($0)).tag($0.value) }
      }
      if calendar.notify != "off" {
        Toggle(isOn: Binding { calendar.notifyAllDay } set: { change(.notifyAllDay($0)) }) {
          SettingsWithHint(
            "All-day events",
            calendar.notify == "alarms"
              ? "As the calendar sets them" : "At \(Words.time(shown.allDayAt)) that day")
        }
        .tint(Tone.primary)
      }
    }
    SettingsGroup {
      NavigationLink {
        ChangeLink(calendar: calendar, model: model)
      } label: {
        VStack(alignment: .leading, spacing: 0) {
          Text("Change link").type(Typography.row).foregroundStyle(Tone.foreground)
          Text(verbatim: calendar.shortUrl).type(Typography.meta).lineLimit(1)
            .foregroundStyle(Tone.mutedForeground)
        }
      }
      .accessibilityIdentifier("change calendar link")
      Button { session.refresh(calendar: id) } label: {
        VStack(alignment: .leading, spacing: 0) {
          Text("Refresh now").type(Typography.row).foregroundStyle(Tone.foreground)
          Text(CalendarLine.status(calendar)).type(Typography.meta)
            .foregroundStyle(
              calendar.error != nil && !calendar.loading ? Tone.destructive : Tone.mutedForeground)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(.rect)
      }
      .disabled(calendar.hidden || calendar.loading)
    }
    SettingsGroup {
      Button("Remove calendar", role: .destructive) {
        // What's typed goes with it.
        removed = true
        session.remove(calendar: id)
        dismiss()
      }
      .accessibilityIdentifier("remove calendar")
    }
  }

  private func change(_ change: CalendarChange) { session.change(calendar: id, change) }

  /// An empty name leaves the one it has.
  private func rename() {
    let named = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !removed, let calendar else { return }
    if named.isEmpty {
      name = calendar.name
      sent = name
    } else if named != sent {
      sent = named
      if named != calendar.name { change(.name(named)) }
    }
  }
}

private struct ChangeLink: View {
  let id: String
  let model: ScreenModel<WebCalendars>
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var link: String
  /// The one it has.
  private let had: String

  init(calendar: WebCalendars.One, model: ScreenModel<WebCalendars>) {
    id = calendar.id
    self.model = model
    had = calendar.url
    _link = State(initialValue: calendar.url)
  }

  private var check: WebCalendars.Check? {
    model.shown.model?.check.flatMap { $0.id == id ? $0 : nil }
  }
  private var ready: Bool { !link.allSatisfy(\.isWhitespace) && check?.checking != true }

  var body: some View {
    List { LinkField(link: $link, check: check, submit: save) }
      .settingsList()
      .navigationTitle("Change link")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Save", action: save).disabled(!ready)
        }
      }
      .onChange(of: check?.done == true) { _, done in if done { dismiss() } }
      .unsaved(link != had && !link.allSatisfy(\.isWhitespace))
      .onDisappear { session.forgetCalendarCheck() }
  }

  private func save() {
    guard ready else { return }
    session.relink(calendar: id, link.trimmingCharacters(in: .whitespacesAndNewlines))
  }
}

extension Words {
  static func calendarNotify(_ choice: WebCalendars.Choice) -> String {
    switch choice.value {
    case "off": String(localized: "Off")
    case "alarms": String(localized: "As the calendar sets them")
    default: choice.before.map(Words.reminder) ?? String(localized: "At the start")
    }
  }

  /// Why a calendar didn't come, by the core's code for it.
  static func calendarError(_ code: String) -> String {
    let parts = code.split(separator: ":", maxSplits: 1)
    switch parts.first {
    case "invalid_url": return String(localized: "That isn’t a calendar link.")
    case "insecure": return String(localized: "iOS only opens secure links, which start with https.")
    case "unreachable": return String(localized: "Couldn’t reach the calendar’s host.")
    case "timeout": return String(localized: "The calendar’s host took too long.")
    case "too_large": return String(localized: "The calendar is too large (over 10 MB).")
    case "too_many_redirects": return String(localized: "The link redirects too often.")
    case "upstream" where parts.count > 1:
      return String(localized: "The calendar’s host refused (HTTP \(String(parts[1]))).")
    case "not_calendar": return String(localized: "That link doesn’t return a calendar.")
    case "offline": return String(localized: "You’re offline.")
    default: return String(localized: "Couldn’t fetch the calendar.")
    }
  }
}
