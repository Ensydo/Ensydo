import EnsydoKit
import SwiftUI

/// A page of Settings, by the web's names for them (`/settings/<id>`).
enum SettingsPage: String, Hashable {
  case all, appearance, notifications, general, tags
}

/// Who's signed in, how the sync is doing, and the way to Settings.
struct AccountView: View {
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @AppStorage(Theme.key) private var theme = Theme.system
  @State private var unsynced: Int?
  @State private var leaving = false
  @State private var path: [SettingsPage]
  @State private var detent: PresentationDetent

  /// `page`: opened right on it.
  init(page: SettingsPage?) {
    _path = State(initialValue: page.map { [$0] } ?? [])
    _detent = State(initialValue: page == nil ? .medium : .large)
  }

  var body: some View {
    NavigationStack(path: $path) {
      List {
        Group {
          head
          if session.server != nil {
            sync
          } else {
            Text("Without an account your tasks are encrypted on this phone and nowhere else.")
              .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          }
          HStack(spacing: 12) {
            SettingsLabel("Theme", .theme)
            ThemePicker(theme: $theme)
          }
          NavigationLink(value: SettingsPage.all) { SettingsLabel("Settings", .settings) }
            .accessibilityIdentifier("settings")
          if let website = URL(string: "https://ensydo.com") {
            Link(destination: website) { SettingsLabel("Website", .website) }
          }
          if session.server != nil {
            Button { signOut(force: false) } label: { SettingsLabel("Log out", .logOut) }
              .disabled(leaving)
          }
        }
        .listRowSeparator(.hidden)
        .listRowBackground(Color.clear)
      }
      .listStyle(.plain)
      .scrollContentBackground(.hidden)
      .background(Tone.popover)
      .font(.callout)
      .navigationTitle("Account")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Done") { dismiss() } }
      .navigationDestination(for: SettingsPage.self) { page in
        SettingsPageView(page: page).toolbar { Button("Done") { dismiss() } }
      }
      .confirmationDialog(
        "\(unsynced ?? 0) changes haven’t been synced yet",
        isPresented: .init(get: { unsynced != nil }, set: { if !$0 { unsynced = nil } }),
        titleVisibility: .visible
      ) {
        Button("Log out and lose them", role: .destructive) { signOut(force: true) }
      }
    }
    .presentationDetents([.medium, .large], selection: $detent)
    // Settings has more to show than half a screen.
    .onChange(of: path) { if !path.isEmpty { detent = .large } }
  }

  private var head: some View {
    HStack(spacing: 12) {
      Face(avatar: session.browse.shown.model?.me, size: 44)
      VStack(alignment: .leading, spacing: 0) {
        Text(
          session.server == nil
            ? String(localized: "On this phone only") : session.email ?? String(localized: "Account")
        )
        .type(Typography.rowSemibold).foregroundStyle(Tone.foreground).lineLimit(1)
        if let server = session.server {
          Text(server.host() ?? server.absoluteString)
            .type(Typography.meta).foregroundStyle(Tone.mutedForeground).lineLimit(1)
        }
      }
    }
    .padding(.vertical, 4)
    .accessibilityElement(children: .combine)
  }

  private var sync: some View {
    HStack(spacing: 12) {
      Glyph(.synced, 18).foregroundStyle(Tone.mutedForeground).frame(width: 22)
      Text(status).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
      Spacer(minLength: 0)
      Button { Task { await session.sync() } } label: {
        Glyph(.repeats, 18).foregroundStyle(Tone.mutedForeground).frame(width: 44, height: 32)
          .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Sync now")
    }
  }

  private var status: String {
    if session.sessionEnded {
      return String(localized: "Your login ended. Log out and in again to sync.")
    }
    return switch session.syncStatus {
    case "syncing": String(localized: "Syncing…")
    case "offline": String(localized: "Offline")
    case "error": String(localized: "Didn’t work, trying again")
    default: String(localized: "Everything is on the server.")
    }
  }

  private func signOut(force: Bool) {
    leaving = true
    Task {
      switch await session.signOut(force: force) {
      case .signedOut: dismiss()
      case .unsynced(let count): unsynced = count
      case .failed(let why): session.problem = why
      }
      leaving = false
    }
  }
}

private struct SettingsPageView: View {
  let page: SettingsPage
  @Environment(Session.self) private var session
  @State private var editing: Settings.Tag?

  var body: some View {
    List {
      switch page {
      case .all: AllSettings()
      case .appearance: AppearancePage()
      default:
        if let settings = session.settings.shown.model {
          switch page {
          case .notifications: NotificationsPage(settings: settings)
          case .general: RegionPage(settings: settings)
          default: TagsPage(tags: settings.tags, editing: $editing)
          }
        }
      }
    }
    .settingsList()
    .sheet(item: $editing) { EditTag(tag: $0).says() }
    .navigationTitle(title)
    .navigationBarTitleDisplayMode(.inline)
  }

  private var title: LocalizedStringKey {
    switch page {
    case .all: "Settings"
    case .appearance: "Appearance"
    case .notifications: "Notifications"
    case .general: "Language & region"
    case .tags: "Tags"
    }
  }
}

private struct AllSettings: View {
  var body: some View {
    Section("App") {
      link("Appearance", .appearance, .appearance)
      link("Notifications", .bell, .notifications)
      link("Language & region", .region, .general)
    }
    .settingsRow()
    Section("Data") {
      link("Tags", .tag, .tags)
    }
    .settingsRow()
  }

  private func link(_ name: LocalizedStringKey, _ icon: Icon, _ page: SettingsPage) -> some View {
    NavigationLink(value: page) { SettingsLabel(name, icon) }
      .accessibilityIdentifier("settings \(page.rawValue)")
  }
}

private struct AppearancePage: View {
  @Environment(Session.self) private var session
  @AppStorage(Theme.key) private var theme = Theme.system

  var body: some View {
    Section {
      ThemePicker(theme: $theme)
    } header: {
      Text("Theme")
    } footer: {
      Text("Text size and animations follow your iPhone’s settings.")
    }
    .settingsRow()
    if let settings = session.settings.shown.model {
      Section("Browse") {
        Toggle(
          "Show task counts in Browse",
          isOn: Binding { settings.prefs.showCounts } set: { session.set(["showCounts": .bool($0)]) })
          .tint(Tone.primary)
      }
      .settingsRow()
    }
  }
}

private struct ThemePicker: View {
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

private struct NotificationsPage: View {
  private struct Choice: Hashable {
    let minutes: Int?
    let words: String
  }

  let settings: Settings
  @Environment(Session.self) private var session

  var body: some View {
    Section {
      Picker(
        selection: Binding {
          settings.notify.reminder
        } set: { minutes in
          session.set(["defaultReminder": minutes.map { .int(Int64($0)) } ?? .null])
        }
      ) {
        ForEach(reminders, id: \.minutes) { Text($0.words).tag($0.minutes) }
      } label: {
        labels("Default reminder", "Added when a task without reminders gets a time")
      }
      Picker(
        selection: Binding {
          settings.notify.nudge
        } set: { nudge in
          var changes: [String: JSON] = ["overdueNudge": .string(nudge.days)]
          if let time = nudge.time { changes["overdueNudgeTime"] = .string(time) }
          session.set(changes)
        }
      ) {
        ForEach(nudges, id: \.self) { Text(Words.nudge($0)).tag($0) }
      } label: {
        labels("Overdue", "One notification with what’s overdue")
      }
    } footer: {
      Text("The server learns when a reminder is due, never what it says.")
    }
    .settingsRow()
    Section {
      Button("Notification settings on this iPhone") {
        if let url = URL(string: UIApplication.openNotificationSettingsURLString) {
          UIApplication.shared.open(url)
        }
      }
      .foregroundStyle(Tone.foreground)
    }
    .settingsRow()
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

  private func said(_ word: ReminderWord?) -> String {
    word.map(Words.reminder) ?? String(localized: "None")
  }

  private func labels(_ name: LocalizedStringKey, _ hint: LocalizedStringKey) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(name).type(Typography.row).foregroundStyle(Tone.foreground)
      Text(hint).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
    }
  }
}

private struct RegionPage: View {
  let settings: Settings
  @Environment(Session.self) private var session

  var body: some View {
    Section {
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
      picker("Week starts on", settings.weekStart, "weekStart") {
        Text("Automatic").tag("auto")
        Text("Monday").tag("mon")
        Text("Sunday").tag("sun")
      }
    } footer: {
      Text("Automatic follows this iPhone’s language and region.")
    }
    .settingsRow()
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

private struct TagsPage: View {
  let tags: [Settings.Tag]
  @Binding var editing: Settings.Tag?

  var body: some View {
    Section {
      if tags.isEmpty {
        Text("No tags yet. Add one to a task and it shows up here.")
          .type(Typography.body).foregroundStyle(Tone.mutedForeground)
      }
      ForEach(tags) { tag in
        Button { editing = tag } label: {
          HStack(spacing: 12) {
            Circle().fill(Tints.color(tag.color)).frame(width: 10, height: 10).frame(width: 22)
            Text(tag.tag).foregroundStyle(Tone.foreground).lineLimit(1)
            Spacer(minLength: 0)
            Text("\(Int(tag.open))").foregroundStyle(Tone.mutedForeground)
              .accessibilityLabel("\(Int(tag.open)) open tasks")
          }
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("tag \(tag.tag)")
      }
    } footer: {
      if !tags.isEmpty {
        Text("Rename a tag or change its colour. A rename changes it on every task that has it.")
      }
    }
    .settingsRow()
  }
}

private struct EditTag: View {
  let tag: Settings.Tag
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var name: String
  /// nil: the tag's own.
  @State private var color: String?
  @State private var removing = false

  init(tag: Settings.Tag) {
    self.tag = tag
    _name = State(initialValue: tag.tag)
    _color = State(initialValue: tag.picked ? tag.color : nil)
  }

  private var named: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
  /// The core drops these around a tag, and a tag of nothing else isn't one.
  private var nameless: Bool { named.allSatisfy { "#/".contains($0) || $0.isWhitespace } }

  var body: some View {
    NavigationStack {
      List {
        Section {
          TextField("Tag name", text: $name, prompt: .quiet("Tag name"))
            .textInputAutocapitalization(.never)
            .submitLabel(.done)
            .accessibilityIdentifier("tag name")
        } footer: {
          Text(
            "Renaming changes the tag on every task that has it. A name that exists merges the two.")
        }
        .settingsRow()
        Section("Colour") {
          LazyVGrid(columns: [GridItem(.adaptive(minimum: 44), spacing: 4)], spacing: 4) {
            Swatch(fill: tag.picked ? Tone.habitNeutral : Tints.color(tag.color), on: color == nil) { color = nil }
              .accessibilityLabel("Automatic")
            ForEach(Tints.names, id: \.self) { value in
              Swatch(fill: Tints.color(value), on: color == value) { color = value }
                .accessibilityLabel(Words.color(value))
            }
          }
        }
        .settingsRow()
        Section {
          Button("Remove tag", role: .destructive) { removing = true }
        }
        .settingsRow()
      }
      .settingsList()
      .navigationTitle("Edit tag")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
        ToolbarItem(placement: .confirmationAction) {
          Button("Save", action: save).disabled(nameless)
        }
      }
      .confirmationDialog(
        "Take “\(tag.tag)” off every task?", isPresented: $removing, titleVisibility: .visible
      ) {
        Button("Remove tag", role: .destructive) {
          session.removeTag(tag.tag)
          dismiss()
        }
      }
    }
  }

  private func save() {
    // The colour first: a rename takes it along.
    if color != (tag.picked ? tag.color : nil) { session.colorTag(tag.tag, color) }
    if named != tag.tag { session.renameTag(tag.tag, to: named) }
    dismiss()
  }
}

// MARK: How the pages look

struct SettingsLabel: View {
  let name: LocalizedStringKey
  let icon: Icon

  init(_ name: LocalizedStringKey, _ icon: Icon) {
    self.name = name
    self.icon = icon
  }

  var body: some View {
    HStack(spacing: 12) {
      Glyph(icon, 18).foregroundStyle(Tone.foreground).frame(width: 22)
      Text(name).foregroundStyle(Tone.foreground)
    }
  }
}

extension View {
  /// Groups of rows on a grey ground: iOS's own list, in Ensydo's colours.
  fileprivate func settingsList() -> some View {
    listStyle(.insetGrouped)
      .scrollContentBackground(.hidden)
      .background(Tone.ground)
      // 16 points, growing with Dynamic Type.
      .font(.callout)
  }

  /// No lines between rows; a group is lighter than what it lies on.
  fileprivate func settingsRow() -> some View {
    listRowSeparator(.hidden).listRowBackground(Tone.cardsCard)
  }
}
