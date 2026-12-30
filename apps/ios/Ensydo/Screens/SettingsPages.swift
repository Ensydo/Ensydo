import EnsydoKit
import SwiftUI

struct AppearancePage: View {
  @Environment(Session.self) private var session
  @AppStorage(Theme.key) private var theme = Theme.system
  @AppStorage(Density.key) private var density = Density.normal
  @AppStorage(NotesPlace.key) private var notes = true
  @Environment(Ways.self) private var ways

  var body: some View {
    SettingsGroup("Theme", hint: "Text size and animations follow your iPhone’s settings.") {
      ThemePicker(theme: $theme)
    }
    if let settings = session.settings.shown.model {
      // @feature:settings.theme
      SettingsGroup("Background") {
        PageRow(name: "Light", colors: PageColor.light, on: settings.prefs.lightBackground) {
          session.set(["lightBackground": .string($0)])
        }
        PageRow(name: "Dark", colors: PageColor.dark, on: settings.prefs.darkBackground) {
          session.set(["darkBackground": .string($0)])
        }
      }
    }
    // @feature:settings.density
    SettingsGroup("Density") {
      Picker("Density", selection: $density) {
        Text("Compact").tag(Density.compact)
        Text("Normal").tag(Density.normal)
        Text("Roomy").tag(Density.roomy)
      }
      .pickerStyle(.segmented)
      .labelsHidden()
      .accessibilityIdentifier("density")
    }
    if let settings = session.settings.shown.model {
      SettingsGroup("Browse") {
        Toggle(
          "Show task counts in Browse",
          isOn: Binding { settings.prefs.showCounts } set: { session.set(["showCounts": .bool($0)]) })
          .tint(Tone.primary)
        // @feature:settings.sidebar-counts
        Toggle(
          "Show list progress in Browse",
          isOn: Binding { settings.prefs.showProgress } set: { session.set(["showProgress": .bool($0)]) })
          .tint(Tone.primary)
          .accessibilityIdentifier("show progress")
        // @feature:settings.notes-view
        Toggle("Notes view", isOn: $notes).tint(Tone.primary)
          .accessibilityIdentifier("notes view")
      }
      BottomBarGroup(places: ways.places)
      DetailActionsGroup(settings: settings)
      // @feature:settings.swipe-actions
      SettingsGroup("Gestures", hint: "What swiping a task all the way does.") {
        swipe("Swipe right", settings.prefs.swipeRight, "swipeRight", settings.swipeOptions)
        swipe("Swipe left", settings.prefs.swipeLeft, "swipeLeft", settings.swipeOptions)
      }
    }
  }

  private func swipe(
    _ name: LocalizedStringKey, _ now: String, _ key: String, _ options: [String]
  ) -> some View {
    Picker(name, selection: Binding { now } set: { session.set([key: .string($0)]) }) {
      ForEach(options, id: \.self) { Text(verbatim: TaskSwipe($0).name).tag($0) }
    }
    .accessibilityIdentifier(key)
  }
}

/// What the tab bar's four places open.
// @feature:settings.bottom-bar
private struct BottomBarGroup: View {
  let places: BarPlaces

  var body: some View {
    if let page = places.page {
      SettingsGroup("Bottom bar", hint: "What the bar’s four places open. Browse stays.") {
        ForEach(Array(places.values.enumerated()), id: \.offset) { at, now in
          Picker("Place \(at + 1)", selection: Binding { now } set: { places.set(at, to: $0) }) {
            ForEach(page.groups, id: \.self) { group in
              Section {
                ForEach(group.choices) { Text(verbatim: $0.title ?? "").tag($0.value) }
              } header: {
                if let heading = group.heading { Text(verbatim: name(heading)) }
              }
            }
          }
          .accessibilityIdentifier("bar place \(at + 1)")
        }
      }
    }
  }

  private func name(_ heading: BarPage.Heading) -> String {
    if heading.shared { return String(localized: "Shared with you") }
    return heading.name ?? String(localized: "Personal")
  }
}

/// The colours a page can have in light or in dark, each as a dot of itself, the one picked ticked.
private struct PageRow: View {
  let name: LocalizedStringKey
  let colors: [PageColor]
  let on: String
  let pick: (String) -> Void

  var body: some View {
    HStack(spacing: 10) {
      Text(name).frame(maxWidth: .infinity, alignment: .leading).accessibilityHidden(true)
      ForEach(Array(colors.enumerated()), id: \.element.name) { at, color in
        let picked = at == Pages.place(on, colors)
        Button {
          if !picked { pick(color.name) }
        } label: {
          Circle().fill(Color(light: color.fill, dark: color.fill))
            // White on white and dark on dark still show.
            .overlay { Circle().strokeBorder(Color(light: color.edge, dark: color.edge)) }
            .overlay {
              if picked {
                Glyph(.check, 16).foregroundStyle(Color(light: color.ink, dark: color.ink))
              }
            }
            .frame(width: ControlSize.control, height: ControlSize.control)
            .contentShape(.circle)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(Text(name) + Text(verbatim: ": ") + Text(words(color.name)))
        .accessibilityAddTraits(picked ? .isSelected : [])
        .accessibilityIdentifier("background \(color.name)")
      }
    }
  }

  private func words(_ name: String) -> LocalizedStringKey {
    switch name {
    case "white": "White (page)"
    case "paper": "Paper"
    case "ivory": "Ivory"
    case "graphite": "Graphite"
    case "charcoal": "Charcoal"
    case "ash": "Ash"
    default: LocalizedStringKey(name)
    }
  }
}

struct ThemePicker: View {
  @Binding var theme: Theme

  var body: some View {
    Picker("Theme", selection: $theme) {
      Text("Light").tag(Theme.light)
      Text("Dark").tag(Theme.dark)
      Text("System").tag(Theme.system)
    }
    .pickerStyle(.segmented)
    .labelsHidden()
  }
}

struct NotificationsPage: View {
  private struct Choice: Hashable {
    let minutes: Int?
    let words: String
  }

  let settings: Settings
  @Environment(Session.self) private var session
  @State private var testFailed = false
  @State private var emails: ReminderEmails?
  @State private var emailsFailed = false

  var body: some View {
    SettingsGroup(hint: "The server learns when a reminder is due, never what it says.") {
      SettingsPicker(
        "Default reminder", "Added when a task without reminders gets a time",
        selection: Binding {
          settings.notify.reminder
        } set: { minutes in
          session.set(["defaultReminder": minutes.map { .int(Int64($0)) } ?? .null])
        }
      ) {
        ForEach(reminders, id: \.minutes) { Text($0.words).tag($0.minutes) }
      }
      SettingsPicker(
        "Overdue", "One notification with what’s overdue",
        selection: Binding {
          settings.notify.nudge
        } set: { nudge in
          var changes: [String: JSON] = ["overdueNudge": .string(nudge.days)]
          if let time = nudge.time { changes["overdueNudgeTime"] = .string(time) }
          session.set(changes)
        }
      ) {
        ForEach(nudges, id: \.self) { Text(Words.nudge($0)).tag($0) }
      }
      SettingsPicker(
        "Streak", "A reminder on the last day to keep a routine’s streak",
        selection: Binding {
          settings.notify.streak
        } set: { time in
          var changes: [String: JSON] = ["streakReminder": time == nil ? "off" : "on"]
          if let time { changes["streakReminderTime"] = .string(time) }
          session.set(changes)
        }
      ) {
        ForEach(streaks, id: \.self) { Text($0.map(Words.time) ?? String(localized: "Off")).tag($0) }
      }
    }
    .task { emails = await session.reminderEmails() }
    if let emails { byEmail(emails) }
    SettingsGroup {
      Button("Send test notification") {
        Task {
          // Asks if iOS never did, so the reminders that waited for it are set too.
          _ = await session.first.allowNotifications()
          let shown = await Notices.test()
          withAnimation(.snappy) { testFailed = !shown }
        }
      }
      .foregroundStyle(Tone.foreground)
      .accessibilityIdentifier("send test")
      if testFailed {
        FormError(words: String(localized: "This device couldn’t show a notification."))
      }
      Button("Notification settings on this iPhone") {
        if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
          UIApplication.shared.open(url)
        }
      }
      .foregroundStyle(Tone.foreground)
    }
    if session.server != nil {
      activity
      ownDevices
    }
  }

  // @feature:updates.shared-notices
  private var activity: some View {
    SettingsGroup(
      "Activity in shared lists",
      hint: "Shown while the app is open. It’s worked out on this device, so the server never learns who it concerns."
    ) {
      Toggle("A task is assigned to me", isOn: told(\.notifyAssigned, "notifyAssigned"))
      Toggle(isOn: told(\.notifyComments, "notifyComments")) {
        SettingsWithHint(
          "Comments on tasks I follow",
          "Tasks assigned to you or by you, made by you, or that you commented on")
      }
      Toggle("A task I follow is done", isOn: told(\.notifyCompleted, "notifyCompleted"))
      Toggle(isOn: told(\.notifyAll, "notifyAll")) {
        SettingsWithHint("All activity", "Every new task, comment and completion by others")
      }
    }
  }

  // @feature:updates.own-devices
  private var ownDevices: some View {
    SettingsGroup("Your other devices") {
      Toggle(isOn: told(\.notifyOwnDevices, "notifyOwnDevices")) {
        SettingsWithHint(
          "Changes from my other devices",
          "When you change a task on another device, a card here says what changed")
      }
    }
  }

  private func told(_ now: KeyPath<Settings.Prefs, Bool>, _ name: String) -> Binding<Bool> {
    Binding { settings.prefs[keyPath: now] } set: { session.set([name: .bool($0)]) }
  }

  private func byEmail(_ emails: ReminderEmails) -> some View {
    SettingsGroup {
      Toggle(isOn: Binding { emails.confirmed && emails.on } set: { email($0, emails) }) {
        SettingsWithHint(
          "Email me when a reminder is due",
          emails.confirmed
            ? "To \(emails.address). The email only says that a reminder is due: the server can’t read your tasks. At most 50 a day."
            : "To \(emails.address), once you confirm it with the link we emailed you. The email only says that a reminder is due: the server can’t read your tasks. At most 50 a day."
        )
      }
      .disabled(!emails.confirmed)
      .accessibilityIdentifier("reminder emails")
      if emailsFailed {
        FormError(words: String(localized: "That didn’t work. Check your connection and try again."))
      }
    }
  }

  /// Switched at once, and back if the server didn't take it.
  private func email(_ on: Bool, _ was: ReminderEmails) {
    emails = .init(address: was.address, confirmed: was.confirmed, on: on)
    Task {
      let done = await session.setReminderEmails(on)
      withAnimation(.snappy) {
        emailsFailed = !done
        if !done { emails = was }
      }
    }
  }

  /// The core's choices, and the one set elsewhere that isn't one of them.
  private var reminders: [Choice] {
    let (n, words) = (settings.notify, settings.reminderWords)
    var all = zip(n.reminders, words.choices).map { Choice(minutes: $0, words: said($1)) }
    if !n.reminders.contains(n.reminder) {
      all.append(Choice(minutes: n.reminder, words: said(words.picked)))
    }
    return all
  }

  private var nudges: [Settings.Nudge] {
    let n = settings.notify
    return n.nudges.contains(n.nudge) ? n.nudges : n.nudges + [n.nudge]
  }

  private var streaks: [String?] {
    let n = settings.notify
    return n.streaks.contains(n.streak) ? n.streaks : n.streaks + [n.streak]
  }

  private func said(_ word: ReminderWord?) -> String {
    word.map(Words.reminder) ?? String(localized: "None")
  }
}

struct RegionPage: View {
  let settings: Settings
  @Environment(Session.self) private var session

  var body: some View {
    SettingsGroup(hint: "Automatic follows this iPhone’s language and region.") {
      // iOS keeps each app's language itself.
      Button {
        if let url = URL(string: UIApplication.openSettingsURLString) {
          UIApplication.shared.open(url)
        }
      } label: {
        HStack {
          Text("Language").foregroundStyle(Tone.foreground)
          Spacer()
          Text(language).foregroundStyle(Tone.mutedForeground)
        }
      }
      picker("Time format", settings.timeFormat, "timeFormat") {
        Text("Automatic").tag("auto")
        Text("24-hour").tag("24")
        Text("12-hour").tag("12")
      }
      picker("Date format", settings.dateFormat, "dateFormat") {
        Text("Automatic").tag("auto")
        Text(verbatim: "15.10.2026").tag("dmy")
        Text(verbatim: "10/15/2026").tag("mdy")
        Text(verbatim: "2026-10-15").tag("ymd")
      }
      picker("Week starts on", settings.weekStart, "weekStart") {
        Text("Automatic").tag("auto")
        Text("Monday").tag("mon")
        Text("Sunday").tag("sun")
      }
    }
  }

  private var language: String {
    let code = Bundle.main.preferredLocalizations.first ?? "en"
    return Locale.current.localizedString(forLanguageCode: code) ?? code
  }

  private func picker(
    _ name: LocalizedStringKey, _ value: String, _ field: String,
    @ViewBuilder choices: () -> some View
  ) -> some View {
    Picker(
      name, selection: Binding { value } set: { session.set([field: .string($0)]) }, content: choices)
  }
}

/// Planning hours, a row for each day of the week.
struct PlanningHours: View {
  let settings: Settings
  @Environment(Session.self) private var session
  private static let usual = Settings.PlanDay(from: "08:00", to: "21:00")

  var body: some View {
    SettingsGroup("Planning hours", hint: "Plan looks for your free time within these hours.") {
      ForEach(days, id: \.self) { day in
        let hours = settings.prefs.planHours[day]
        let name = Calendar.current.standaloneWeekdaySymbols[day]
        Toggle(isOn: Binding { hours != nil } set: { set(day, $0 ? Self.usual : nil) }) {
          // Both times beside the day, or under it where that's too much for a line.
          ViewThatFits(in: .horizontal) {
            HStack(spacing: 6) {
              Text(verbatim: name).lineLimit(1).fixedSize()
              Spacer(minLength: 6)
              times(day, name, hours)
            }
            VStack(alignment: .leading, spacing: 0) {
              Text(verbatim: name)
              times(day, name, hours)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
          }
        }
        .tint(Tone.primary)
        .accessibilityLabel(name)
        .accessibilityIdentifier("plan \(day)")
      }
    }
  }

  /// In the week's order; the settings keep Sunday first.
  private var days: [Int] {
    guard settings.prefs.planHours.count == 7 else { return [] }
    let first =
      switch settings.weekStart {
      case "sun": 0
      case "mon": 1
      default: Calendar.current.firstWeekday - 1
      }
    return (0..<7).map { (first + $0) % 7 }
  }

  @ViewBuilder
  private func times(_ day: Int, _ name: String, _ hours: Settings.PlanDay?) -> some View {
    if let hours {
      HStack(spacing: 4) {
        time(hours.from, Settings.Prefs.planTimes.filter { $0 < hours.to }) {
          set(day, .init(from: $0, to: hours.to))
        }
        .accessibilityLabel("\(name), from")
        Text(verbatim: "–").foregroundStyle(Tone.mutedForeground).accessibilityHidden(true)
        time(hours.to, Settings.Prefs.planTimes.filter { $0 > hours.from }) {
          set(day, .init(from: hours.from, to: $0))
        }
        .accessibilityLabel("\(name), until")
      }
      .fixedSize()
    } else {
      Text("No planning").type(Typography.meta).foregroundStyle(Tone.mutedForeground).fixedSize()
    }
  }

  private func time(_ now: String, _ all: [String], _ pick: @escaping (String) -> Void) -> some View {
    Menu {
      Picker("Time", selection: Binding { now } set: { if $0 != now { pick($0) } }) {
        ForEach(all, id: \.self) { Text(verbatim: said($0)).tag($0) }
      }
    } label: {
      HStack(spacing: 2) {
        Text(verbatim: said(now)).foregroundStyle(Tone.foreground)
        Glyph(.chevronDown, 14).foregroundStyle(Tone.mutedForeground)
      }
      .frame(minHeight: ControlSize.control)
      .contentShape(.rect)
    }
    .accessibilityValue(said(now))
  }

  /// The day's end is said as its beginning is.
  private func said(_ time: String) -> String { Words.time(time == "24:00" ? "00:00" : time) }

  private func set(_ day: Int, _ hours: Settings.PlanDay?) {
    session.set(["planHours": settings.prefs.planned(day, hours)])
  }
}

struct HelpPage: View {
  /// Out of the account and its settings.
  let leave: () -> Void
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways
  @State private var touring = false
  @State private var again = false

  var body: some View {
    SettingsGroup {
      // @feature:onboarding.tour
      Button {
        touring = true
        Task {
          defer { touring = false }
          if await ways.tour(session) { leave() }
        }
      } label: {
        HStack(spacing: 12) {
          Glyph(.forYou, 18).foregroundStyle(Tone.foreground).frame(minWidth: 22)
          SettingsWithHint(
            "Take the tour", "Sample lists to try every feature on. End the tour with one tap.")
        }
      }
      .disabled(touring)
      .accessibilityIdentifier("take the tour")
      // @feature:onboarding.guide
      Button {
        session.guide.restart()
        ways.go(.inbox, fresh: true)
        leave()
      } label: {
        HStack(spacing: 12) {
          Glyph(.compass, 18).foregroundStyle(Tone.foreground).frame(minWidth: 22)
          SettingsWithHint("First steps", "See them again, on a task of your own")
        }
      }
      .accessibilityIdentifier("first steps")
      SettingsLink("Guide", "ensydo.com/guide", .guide, to: "https://ensydo.com/guide/")
    }
    if let prefs = session.settings.shown.model?.prefs {
      SettingsGroup {
        Toggle(isOn: Binding { prefs.tips } set: { session.set(["tips": .bool($0)]) }) {
          SettingsWithHint(
            "Tips while you work", "Now and then a tip on a faster way to do what you just did")
        }
        .tint(Tone.primary)
        .accessibilityIdentifier("tips")
        // @feature:settings.tips-reset
        if again {
          SettingsNote(String(localized: "Tips will show again"))
        } else {
          SettingsAction("Show all tips again", id: "tips again") {
            session.tips.reset()
            again = true
          }
        }
      }
    }
    HelpTipCards { tip in
      if tip == .swipe { session.tips.learned(.swipe) }
      ways.tipCame = false
      ways.tip = tip
      // Not every place has tasks of its own.
      if ![.inbox, .today, .upcoming].contains(ways.tab) { ways.go(.inbox, fresh: true) }
      leave()
    }
  }
}

struct AboutPage: View {
  private var version: String {
    Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""
  }

  var body: some View {
    Section {
      HStack(alignment: .top, spacing: 16) {
        Image("Mark").resizable().scaledToFit().frame(width: 64, height: 64)
          .accessibilityHidden(true)
        VStack(alignment: .leading, spacing: 2) {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(verbatim: "Ensydo").type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
            Text(verbatim: version).type(Typography.row).foregroundStyle(Tone.mutedForeground)
          }
          Text("The private task manager.").type(Typography.rowMedium)
            .foregroundStyle(Tone.foreground)
          Text("Lists, boards, calendars and routines. For yourself, or shared with others.")
            .type(Typography.row).foregroundStyle(Tone.mutedForeground)
        }
      }
      .accessibilityElement(children: .combine)
      .listRowSeparator(.hidden)
      .listRowBackground(Color.clear)
    }
    SettingsGroup {
      SettingsLink("Website", "ensydo.com", .website, to: "https://ensydo.com")
      SettingsLink("Guide", "ensydo.com/guide", .guide, to: "https://ensydo.com/guide/")
      SettingsLink(
        "Source code", "Free software under the GNU AGPL 3.0.", .code,
        to: "https://github.com/Ensydo/Ensydo")
      // @feature:settings.get-apps
      SettingsLink(
        "Get the apps", "Android, desktop and the browser extension, on ensydo.com.", .devices,
        to: "https://ensydo.com/download/")
      NavigationLink(value: SettingsPage.licenses) {
        HStack(spacing: 12) {
          Glyph(.licenses, 18).foregroundStyle(Tone.foreground).frame(minWidth: 22)
          SettingsWithHint(
            "Open-source licenses", "Every open-source package in Ensydo, with its license.")
        }
      }
      .accessibilityIdentifier("settings licenses")
    }
  }
}

/// A row that leaves the app for a page on the web.
private struct SettingsLink: View {
  let name: LocalizedStringKey
  let hint: LocalizedStringKey
  let icon: Icon
  let page: URL?

  init(_ name: LocalizedStringKey, _ hint: LocalizedStringKey, _ icon: Icon, to page: String) {
    self.name = name
    self.hint = hint
    self.icon = icon
    self.page = URL(string: page)
  }

  var body: some View {
    if let page {
      Link(destination: page) {
        HStack(spacing: 12) {
          Glyph(icon, 18).foregroundStyle(Tone.foreground).frame(minWidth: 22)
          SettingsWithHint(name, hint)
        }
      }
    }
  }
}
