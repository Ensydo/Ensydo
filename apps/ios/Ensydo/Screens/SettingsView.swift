import EnsydoKit
import SwiftUI

/// A page of Settings, by the web's names for them (`/settings/<id>`). The core lists more: those
/// this app has no page for yet are left out.
enum SettingsPage: String, Hashable, CaseIterable {
  case all, profile, appearance, notifications, general, calendars, tags, templates, importing = "import", data, privacy, plan, groups, agents, help, about
  case feedback = "yourfeedback"
  /// Under About.
  case licenses
  /// Under Import, one for each `ImportSource`.
  case ticktick, google, todoist, ics, pasted

  var name: String {
    switch self {
    case .all: String(localized: "Settings")
    case .profile: String(localized: "Profile")
    case .appearance: String(localized: "Appearance")
    case .notifications: String(localized: "Notifications")
    case .general: String(localized: "Language & region")
    case .calendars: String(localized: "Calendars")
    case .tags: String(localized: "Tags")
    case .templates: String(localized: "Templates")
    case .importing: String(localized: "Import")
    case .data: String(localized: "Backup & export")
    case .privacy: String(localized: "Privacy & security")
    case .plan: String(localized: "Plan")
    case .groups: String(localized: "Groups")
    case .agents: String(localized: "API keys & agents")
    case .help: String(localized: "Help")
    case .feedback: String(localized: "Feedback")
    case .about: String(localized: "About")
    case .licenses: String(localized: "Open-source licenses")
    case .ticktick: "TickTick"
    case .google: "Google Tasks"
    case .todoist: "Todoist"
    case .ics: String(localized: "Calendar tasks (.ics)")
    case .pasted: String(localized: "Text or Markdown")
    }
  }

  /// What a search finds it by, besides its name.
  var words: String {
    switch self {
    case .profile: String(localized: "Your name, picture, letters and colour.")
    case .appearance: String(localized: "How the app looks and feels.")
    case .notifications: String(localized: "Reminders on this device.")
    case .general: String(localized: "Language, time and the first day of the week.")
    case .calendars: String(localized: "Events from other calendars, and the hours your days are planned in.")
    case .tags:
      String(
        localized:
          "Rename a tag or change its colour. A rename changes it on every task that has it.")
    case .templates:
      String(
        localized:
          "A template keeps a list’s sections and open tasks. Dates shift to the day you use it.")
    case .importing: String(localized: "Bring your tasks over from another app.")
    case .data: String(localized: "Back up your tasks or export them.")
    case .privacy:
      String(
        localized:
          "How you sign in and unlock, the devices signed in, and what the server can and can’t see."
      )
    case .plan:
      String(
        localized: "Sync between your devices, a copy on the server, shared lists and agents.")
    case .groups:
      String(
        localized:
          "Family and friends: share areas and lists with everyone in a group at once.")
    case .agents:
      String(
        localized:
          "Agents (like an AI assistant) work in the lists you add them to, under their own name, without an account of their own. You can assign them tasks. API keys let your own scripts log in as you."
      )
    case .feedback: String(localized: "What you sent us, and what the team answered.")
    case .licenses:
      String(localized: "Every open-source package in Ensydo, with its license.")
    case .ticktick:
      String(
        localized:
          "In TickTick’s web app, Settings → Account → Generate backup, then choose that CSV file here."
      )
    case .google:
      String(
        localized:
          "On takeout.google.com, deselect all, select Tasks and export. Then choose the zip file you get here, as it is."
      )
    case .todoist:
      String(
        localized:
          "In Todoist, open Settings → Integrations → Developer, copy your API token and paste it here. This phone reads your projects, tasks and comments straight from Todoist; the token is used for this one read and not saved anywhere."
      )
    case .ics:
      String(
        localized:
          "From Nextcloud Tasks, Tasks.org, Thunderbird or another CalDAV app: export a task list as an .ics file and choose it here. Several files become several lists."
      )
    case .pasted:
      String(
        localized:
          "Paste a list from Notes, Notion, Obsidian, an email…: one task per line. Indent for subtasks, - [ ] and - [x] for open and done, # headings for sections. Dates, #tags and !priority work as in quick add."
      )
    case .all, .help, .about: ""
    }
  }

  var icon: Icon {
    switch self {
    case .all: .settings
    case .profile: .person
    case .appearance: .appearance
    case .notifications: .bell
    case .general: .region
    case .calendars: .calendar
    case .tags: .tag
    case .templates: .template
    case .data: .archive
    case .privacy: .shield
    case .plan: .card
    case .groups: .people
    case .agents: .robot
    case .help: .help
    case .feedback: .feedback
    case .about: .about
    case .licenses: .licenses
    case .importing, .ticktick, .google, .todoist, .ics, .pasted: .imports
    }
  }
}

/// Who's signed in, how the sync is doing, and the way to Settings.
struct AccountView: View {
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways
  @Environment(\.dismiss) private var dismiss
  @AppStorage(Theme.key) private var theme = Theme.system
  /// The question before any log-out shows.
  @State private var asking = false
  @State private var unsynced: Int?
  @State private var files: Int?
  @State private var leaving = false
  /// Asked: files picked and not sent go with the log-in.
  @State private var dropping = false
  @State private var problem: String?
  /// The page it opened on, which then is the first one: Done leaves from there, and there's
  /// nothing to go back to.
  private let first: SettingsPage?
  @State private var path: [SettingsPage] = []
  @State private var detent: PresentationDetent

  /// As tall as the groups are, about.
  private static let half = PresentationDetent.fraction(0.8)

  /// `page`: opened right on it.
  init(page: SettingsPage?) {
    first = page
    _detent = State(initialValue: page == nil ? Self.half : .large)
  }

  var body: some View {
    NavigationStack(path: $path) {
      Group {
        if let first {
          if first == .all {
            SettingsPageView(page: first, first: true) { dismiss() }
          } else {
            SettingsPageView(page: first) { dismiss() }
              .environment(\.leaves, { dismiss() })
          }
        } else {
          account
        }
      }
      .navigationDestination(for: SettingsPage.self) { page in
        SettingsPageView(page: page) { dismiss() }
      }
    }
    .environment(\.grounded, true)
    .presentationDetents([Self.half, .large], selection: $detent)
    // Behind the bars too, which let it through.
    .presentationBackground(Tone.ground)
    // Settings has more to show than half a screen.
    .onChange(of: path) { if !path.isEmpty { detent = .large } }
  }

  private var account: some View {
    List {
      SettingsGroup {
        head
        if session.server != nil {
          sync
          // It locks by itself, but not over files that can't go up without a login.
          if session.sessionEnded {
            Button {
              if session.files.unsent { dropping = true } else { logInAgain() }
            } label: { SettingsLabel("Log in again", .logIn) }
              .disabled(leaving)
              .accessibilityIdentifier("log in again")
            if let problem {
              Text(verbatim: problem).type(Typography.meta).foregroundStyle(Tone.destructive)
            }
          }
          if let waiting = session.localWaiting {
            Text(Self.words(waiting)).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          }
        } else {
          Text("Without an account your tasks are encrypted on this phone and nowhere else.")
            .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          Button { startSyncing() } label: { SettingsLabel("Start syncing", .synced) }
            .disabled(leaving)
            .accessibilityIdentifier("start syncing")
          if let problem {
            Text(verbatim: problem).type(Typography.meta).foregroundStyle(Tone.destructive)
          }
        }
      }
      SettingsGroup {
        HStack(spacing: 12) {
          SettingsLabel("Theme", .theme)
          ThemePicker(theme: $theme)
        }
      }
      SettingsGroup {
        if let steps = session.first.screen, steps.begun, steps.open > 0 {
          Button {
            session.first.open()
            ways.pages[.inbox] = nil
            ways.tab = .inbox
            dismiss()
          } label: {
            HStack(spacing: 12) {
              SettingsLabel("Get started (steps)", .rocket)
                .frame(maxWidth: .infinity, alignment: .leading)
              Text("\(steps.done) of \(steps.steps.count)").monospacedDigit()
                .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
            }
            .contentShape(.rect)
          }
          .accessibilityIdentifier("get started")
        }
        NavigationLink(value: SettingsPage.all) { SettingsLabel("Settings", .settings) }
          .accessibilityIdentifier("settings")
      }
      SettingsGroup {
        NavigationLink(value: SettingsPage.feedback) {
          HStack(spacing: 12) {
            SettingsLabel("Send feedback", .feedback)
            Spacer(minLength: 0)
            if !session.feedback.unread.isEmpty { NewReply() }
          }
        }
        .accessibilityIdentifier("feedback")
        NavigationLink(value: SettingsPage.help) { SettingsLabel("Help & tips", .help) }
          .accessibilityIdentifier("help")
        if let website = URL(string: "https://ensydo.com") {
          Link(destination: website) { SettingsLabel("Website", .website) }
        }
      }
      if session.server != nil {
        SettingsGroup {
          Button { asking = true } label: { SettingsLabel("Log out", .logOut) }
            .disabled(leaving)
        }
      }
    }
    .settingsList()
    .listSectionSpacing(12)
    .navigationTitle("Account")
    .navigationBarTitleDisplayMode(.inline)
    .toolbar { Button("Done") { dismiss() } }
    // Always asked: half-written things are on this phone only, and no count has them (tCnzQpJp).
    // @feature:account.logout
    .alert("Log out?", isPresented: $asking) {
      Button("Log out", role: .destructive) { signOut(force: false) }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text(
        verbatim: [
          String(
            localized:
              "Unsent comments, unfinished new tasks and attachments that aren’t uploaded yet will be lost."),
          String(
            localized:
              "Your tasks are removed from this phone and stay in your account. Unsynced changes are synced first; if that fails, you’re asked again."),
        ].joined(separator: "\n\n"))
    }
    .confirmationDialog(
      "\(unsynced ?? 0) changes haven’t been synced yet",
      isPresented: .init(get: { unsynced != nil }, set: { if !$0 { unsynced = nil } }),
      titleVisibility: .visible
    ) {
      Button("Log out and lose them", role: .destructive) { signOut(force: true) }
    }
    .leavingFiles($files) { signOut(force: false, dropping: true) }
    .confirmationDialog(
      "Files you picked haven’t been sent yet", isPresented: $dropping, titleVisibility: .visible
    ) {
      Button("Log in and drop them", role: .destructive) { logInAgain() }
    } message: {
      Text("You’ll have to pick them again. Everything else you changed stays on this phone.")
    }
  }

  private var head: some View {
    HStack(spacing: 12) {
      OwnFace(size: 44)
      VStack(alignment: .leading, spacing: 0) {
        Text(
          session.server == nil
            ? String(localized: "On this phone only")
            : Browse.accountName(session.browse.shown.model, email: session.email)
              ?? String(localized: "Account")
        )
        .type(Typography.rowSemibold).foregroundStyle(Tone.foreground).lineLimit(1)
        if session.server != nil, let email = session.email {
          Text(verbatim: email)
            .type(Typography.meta).foregroundStyle(Tone.mutedForeground).lineLimit(1)
        }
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
      Glyph(.synced, 18).foregroundStyle(Tone.mutedForeground).frame(minWidth: 22)
      Text(status).type(Typography.meta)
        .foregroundStyle(session.syncTrouble ? Tone.destructive : Tone.mutedForeground)
        .fixedSize(horizontal: false, vertical: true)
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
      return String(localized: "Your login ended. Log in again to sync.")
    }
    // The retries' own words would say less.
    if let limit = session.syncLimit, session.syncStatus != "syncing" {
      let words = Words.limit(limit)
      return "\(words.what) \(words.helps)"
    }
    return switch session.syncStatus {
    case "syncing": String(localized: "Syncing…")
    case "offline": String(localized: "Offline")
    case "error": String(localized: "Didn’t work, trying again")
    default:
      String(localized: "Everything is on the server.")
    }
  }

  // @feature:sync.start
  private func startSyncing() {
    leaving = true
    problem = nil
    Task {
      problem = await session.startSyncing().map(Words.notSyncing)
      leaving = false
    }
  }

  private static func words(_ waiting: Session.LocalWaiting) -> String {
    if waiting.onlyFiles {
      return String(
        localized: "Some attachments from this phone aren’t uploaded yet. They go up by themselves.")
    }
    return waiting.tasks > 0
      ? String(localized: "\(waiting.tasks) tasks from this phone will be added when you’re online.")
      : String(localized: "The lists from this phone will be added when you’re online.")
  }

  private func logInAgain() {
    leaving = true
    problem = nil
    Task {
      if await !session.logInAgain() {
        problem = String(
          localized: "That didn’t work. Everything is still on this phone, so try again.")
      }
      leaving = false
    }
  }

  private func signOut(force: Bool, dropping: Bool = false) {
    leaving = true
    Task {
      switch await session.signOut(force: force, dropping: dropping) {
      case .signedOut: dismiss()
      case .unsynced(let count): unsynced = count
      case .files(let count): files = count
      case .failed(let why): session.problem = why
      }
      leaving = false
    }
  }
}

extension Session {
  /// It doesn't go away by itself: the way to the account shows a dot for it.
  var syncTrouble: Bool { server != nil && (sessionEnded || syncLimit != nil) }
}

extension View {
  /// Asked before a log-out drops files the server doesn't have yet.
  func leavingFiles(_ count: Binding<Int?>, leave: @escaping () -> Void) -> some View {
    confirmationDialog(
      "\(count.wrappedValue ?? 0) files haven’t been uploaded yet",
      isPresented: Binding { count.wrappedValue != nil } set: { if !$0 { count.wrappedValue = nil } },
      titleVisibility: .visible
    ) {
      Button("Log out without them", role: .destructive, action: leave)
    }
  }
}

private struct SettingsPageView: View {
  let page: SettingsPage
  /// The account and its settings begin with it.
  var first = false
  /// Out of the account and its settings.
  let leave: () -> Void
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways

  var body: some View {
    Group {
      if page == .all {
        AllSettings(
          settings: session.settings.shown.model, hub: session.hub, leave: first ? leave : nil)
      } else if page == .privacy {
        SecurityPage()
      } else if page == .data {
        BackupPage {
          leave()
          ways.openDrafts()
        }
      } else if page == .licenses {
        LicensesPage()
      } else if page == .feedback {
        FeedbackPage(feedback: session.feedback)
      } else if page == .plan {
        PlanPage()
      } else if page == .groups {
        GroupsPage(hub: session.hub)
      } else if page == .agents {
        AccessPage(session: session)
      } else if page == .templates {
        TemplatesPage(hub: session.hub) {
          ways.open(.list($0))
          leave()
        }
      } else if let source = ImportSource.allCases.first(where: { $0.page == page }) {
        ImportSourcePage(source: source)
      } else if page == .calendars {
        CalendarSettings(settings: session.settings.shown.model, hub: session.hub)
      } else {
        List { rows }.settingsList()
      }
    }
    .modifier(SettingsHead(page: page))
  }

  @ViewBuilder private var rows: some View {
    switch page {
    case .all, .privacy, .data, .calendars, .licenses, .feedback, .templates, .groups, .agents, .plan,
      .ticktick, .google, .todoist, .ics, .pasted:
      EmptyView()
    case .importing: ImportPage()
    case .appearance: AppearancePage()
    case .help: HelpPage(leave: leave)
    case .about: AboutPage()
    case .profile, .notifications, .general, .tags:
      if let settings = session.settings.shown.model {
        switch page {
        case .profile: ProfilePage(settings: settings)
        case .notifications: NotificationsPage(settings: settings)
        case .general: RegionPage(settings: settings)
        default: TagsPage(tags: settings.tags)
        }
      }
    }
  }
}

/// A page's name with its icon and what it's about. The first page has its own, with its search.
private struct SettingsHead: ViewModifier {
  let page: SettingsPage

  func body(content: Content) -> some View {
    if page == .all {
      content
    } else {
      content.header(page.name, about: page.words, finds: false) {
        Glyph(page.icon, 30).foregroundStyle(Tone.mutedForeground)
      }
    }
  }
}

/// The pages in their groups, or what a search finds.
private struct AllSettings: View {
  let settings: Settings?
  /// It's the sheet's first page, and has the way out.
  let leave: (() -> Void)?
  @Environment(Session.self) private var session
  @AppStorage(Theme.key) private var theme = Theme.system
  @State private var finder: SettingsFinder
  /// Nil until the search in the head is opened.
  @State private var looking = Launch.settingsSearch
  private var query: String { looking ?? "" }

  init(settings: Settings?, hub: ScreenHub, leave: (() -> Void)?) {
    self.settings = settings
    self.leave = leave
    _finder = State(initialValue: SettingsFinder(hub))
  }

  var body: some View {
    List {
      if query.allSatisfy(\.isWhitespace) {
        if session.recoveryUnsaved { unsaved }
        me
        ForEach(groups, id: \.first) { pages in
          SettingsGroup(name(pages.first?.group)) {
            ForEach(pages) { page in
              if let page = SettingsPage(rawValue: page.id) { link(page, page.name, value(page)) }
            }
          }
        }
      } else if let found = finder.found, !found.hits.isEmpty {
        SettingsGroup {
          ForEach(found.hits, id: \.self) { hit in
            if let page = SettingsPage(rawValue: hit.section) {
              link(page, hit.title, hit.setting ? page.name : nil)
            }
          }
        }
      }
    }
    .settingsList()
    .overlay {
      if let found = finder.found, found.hits.isEmpty, found.query == query {
        Text("No setting matches “\(query)”.")
          .type(Typography.body).foregroundStyle(Tone.mutedForeground)
          .multilineTextAlignment(.center).padding(24)
      }
    }
    .scrollDismissesKeyboard(.immediately)
    // The owner's: no bar below the name, the button turns into it.
    .header(SettingsPage.all.name, looking: $looking, leave: leave) {
      Glyph(SettingsPage.all.icon, 30).foregroundStyle(Tone.mutedForeground)
    }
    // Again once the pages are there: only what's on them is found.
    .task(id: [query] + pages.map(\.id)) { await finder.run(query, words) }
  }

  /// The key an account began with was never typed in again.
  private var unsaved: some View {
    SettingsGroup {
      NavigationLink(value: SettingsPage.privacy) {
        HStack(spacing: 12) {
          Glyph(.key, 18).foregroundStyle(Tone.warning).frame(minWidth: 22)
          SettingsWithHint(
            "Your recovery key isn’t saved yet",
            "It’s the only way back in if you forget your password. Make a new one and keep it.")
        }
        .padding(.vertical, 4)
      }
      .accessibilityIdentifier("recovery unsaved")
    }
  }

  /// Who's using it, first: the way to their profile.
  @ViewBuilder private var me: some View {
    SettingsGroup {
      if session.server == nil {
        meCard(String(localized: "Only on this device"), nil)
      } else {
        NavigationLink(value: SettingsPage.profile) {
          meCard(settings?.profile?.name, session.email)
        }
        .accessibilityIdentifier("settings profile")
      }
    }
  }

  private func meCard(_ name: String?, _ email: String?) -> some View {
    // Without a name of their own, the row still says what it is.
    let name = name.flatMap { $0.isEmpty ? nil : $0 } ?? SettingsPage.profile.name
    return HStack(spacing: 12) {
      OwnFace(avatar: settings?.profile?.avatar, size: 44)
      VStack(alignment: .leading, spacing: 0) {
        Text(verbatim: name)
          .type(Typography.rowSemibold).foregroundStyle(Tone.foreground).lineLimit(1)
        if let email {
          Text(verbatim: email).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
            .lineLimit(1)
        }
      }
    }
    .padding(.vertical, 6)
  }

  private func link(_ page: SettingsPage, _ name: String, _ value: String?) -> some View {
    NavigationLink(value: page) {
      HStack(spacing: 12) {
        SettingsLabel(verbatim: name, page.icon)
        Spacer(minLength: 0)
        if page == .feedback, !session.feedback.unread.isEmpty { NewReply() }
        if let value { Text(verbatim: value).foregroundStyle(Tone.mutedForeground) }
      }
    }
    .accessibilityIdentifier("settings \(page.rawValue)")
  }

  /// The ones this app has, as the core orders them. A profile, groups and agents need an account.
  private var pages: [Settings.Page] {
    (settings?.sections ?? []).filter {
      SettingsPage(rawValue: $0.id) != nil
        && (session.server != nil || !["profile", "groups", "agents"].contains($0.id))
        && ($0.id != "plan" || session.plan?.page != nil)
    }
  }

  private var groups: [[Settings.Page]] {
    // The profile has its card above them.
    pages.filter { $0.id != "profile" }.reduce(into: []) { all, page in
      if all.last?.last?.group == page.group, !all.isEmpty {
        all[all.count - 1].append(page)
      } else {
        all.append([page])
      }
    }
  }

  private func name(_ group: String?) -> LocalizedStringKey? {
    switch group {
    case "app": "App"
    case "connections": "Connections"
    case "data": "Data"
    case "account": "Account"
    case "help": "Help"
    default: nil
    }
  }

  private func value(_ page: SettingsPage) -> String? {
    guard page == .appearance else { return nil }
    return switch theme {
    case .light: String(localized: "Light")
    case .dark: String(localized: "Dark")
    case .system: nil
    }
  }

  /// Only the settings this app has.
  private var words: SettingsWords {
    let known = pages.compactMap { SettingsPage(rawValue: $0.id) }
    return SettingsWords(
      settings: [
        "settings_language": String(localized: "Language"),
        "settings_date_format": String(localized: "Date format"),
        "settings_time_format": String(localized: "Time format"),
        "settings_week_start": String(localized: "Week starts on"),
        "settings_theme": String(localized: "Theme"),
        "settings_background": String(localized: "Background"),
        "settings_density": String(localized: "Density"),
        "settings_counts": String(localized: "Show task counts in Browse"),
        "settings_progress": String(localized: "Show list progress in Browse"),
        "settings_notes_view": String(localized: "Notes view"),
        "settings_swipe_right": String(localized: "Swipe right"),
        "settings_swipe_left": String(localized: "Swipe left"),
        "default_reminder": String(localized: "Default reminder"),
        "nudge_setting": String(localized: "Overdue"),
        "settings_recovery": String(localized: "Recovery key"),
        "settings_change_password": String(localized: "Change password"),
        "two_step": String(localized: "Two-factor authentication"),
        "settings_backup": String(localized: "Backup"),
        "settings_export": String(localized: "Export"),
        "local_delete_group": String(localized: "Delete everything"),
        "delete_account": String(localized: "Delete account"),
        "settings_get_apps": String(localized: "Get the apps"),
      ],
      pages: Dictionary(
        uniqueKeysWithValues: known.map { ($0.rawValue, .init(name: $0.name, about: $0.words)) }))
  }
}

// MARK: How the pages look

struct SettingsLabel: View {
  private let name: Text
  private let icon: Icon

  init(_ name: LocalizedStringKey, _ icon: Icon) {
    self.name = Text(name)
    self.icon = icon
  }

  init(verbatim name: String, _ icon: Icon) {
    self.name = Text(verbatim: name)
    self.icon = icon
  }

  var body: some View {
    HStack(spacing: 12) {
      Glyph(icon, 18).foregroundStyle(Tone.mutedForeground).frame(minWidth: 22)
      name.foregroundStyle(Tone.foreground)
    }
  }
}

/// A setting's name with a line about it under it.
struct SettingsWithHint: View {
  let name: LocalizedStringKey
  let hint: LocalizedStringKey

  init(_ name: LocalizedStringKey, _ hint: LocalizedStringKey) {
    self.name = name
    self.hint = hint
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Text(name).type(Typography.row).foregroundStyle(Tone.foreground)
      Text(hint).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
    }
  }
}

/// A name with a hint below it, and what's chosen beside both: iOS's own row puts a choice under a
/// name this long, and further in.
struct SettingsPicker<Value: Hashable, Choices: View>: View {
  let name: LocalizedStringKey
  let hint: LocalizedStringKey
  @Binding var selection: Value
  @ViewBuilder let choices: Choices
  @Environment(\.dynamicTypeSize) private var size

  init(
    _ name: LocalizedStringKey, _ hint: LocalizedStringKey, selection: Binding<Value>,
    @ViewBuilder choices: () -> Choices
  ) {
    self.name = name
    self.hint = hint
    _selection = selection
    self.choices = choices()
  }

  var body: some View {
    // In large text there's no room for the choice beside the name.
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 0))
      : AnyLayout(HStackLayout(spacing: 12))
    layout {
      SettingsWithHint(name, hint).frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityHidden(true)
      // iOS's own never wraps: beyond this size a long choice would be cut or widen the row.
      Picker(name, selection: $selection) { choices }.labelsHidden().fixedSize()
        .dynamicTypeSize(...DynamicTypeSize.accessibility1)
    }
  }
}

/// Rows lighter than what they lie on, without lines between them; a name above, a hint below.
struct SettingsGroup<Rows: View>: View {
  let name: Text?
  let hint: LocalizedStringKey?
  @ViewBuilder let rows: Rows

  init(
    _ name: LocalizedStringKey? = nil, hint: LocalizedStringKey? = nil, @ViewBuilder rows: () -> Rows
  ) {
    self.name = name.map { Text($0) }
    self.hint = hint
    self.rows = rows()
  }

  /// Under a name of the user's own.
  init(verbatim name: String, @ViewBuilder rows: () -> Rows) {
    self.name = Text(verbatim: name)
    self.hint = nil
    self.rows = rows()
  }

  var body: some View {
    Section {
      rows.listRowSeparator(.hidden).listRowBackground(Tone.cardsCard)
    } header: {
      if let name {
        name.type(Typography.meta).fontWeight(.medium).textCase(nil)
          .foregroundStyle(Tone.mutedForeground)
      }
    } footer: {
      if let hint { Text(hint).type(Typography.meta).foregroundStyle(Tone.mutedForeground) }
    }
  }
}

extension View {
  /// Groups of rows on a grey ground: iOS's own list, in Ensydo's colours.
  func settingsList() -> some View {
    listStyle(.insetGrouped)
      .scrollContentBackground(.hidden)
      .contentMargins(.horizontal, 8, for: .scrollContent)
      // iOS's own is far, and more so over a group without a name.
      .contentMargins(.top, 12, for: .scrollContent)
      .listSectionSpacing(24)
      .environment(\.defaultMinListRowHeight, ControlSize.control)
      // Also behind the head, whose room is the list's safe area.
      .background(Tone.ground.ignoresSafeArea())
      // A list's background ends at the bars all the same; the page's own reaches behind them.
      .containerBackground(Tone.ground, for: .navigation)
      .rowType(Typography.row)
  }
}
