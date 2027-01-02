import EnsydoKit
import Network
import SwiftUI
import WidgetKit

@main
struct EnsydoApp: App {
  @UIApplicationDelegateAdaptor private var app: AppDelegate
  @State private var session = Launch.session()
  @Environment(\.scenePhase) private var scene

  var body: some Scene {
    WindowGroup {
      Group {
        if UserDefaults.standard.bool(forKey: "plainswitch") { PlainSwitches() } else { RootView() }
      }
        .logsTouches()
        .hearsFingers()
        .environment(session)
        .task {
          await session.start()
          if Launch.demo, session.phase == .welcome {
            await session.startLocal()
            if !Launch.steps { session.first.hide(quietly: true) }
            await session.fillDemo(long: UserDefaults.standard.bool(forKey: "long"))
            if Launch.routines { await session.fillDemoRoutines() }
            if Launch.ownNews, let task = await session.add(NewsDesk.sample, from: .other) {
              session.news.sampleOwn(task)
            }
            switch Launch.links.first {
            case "comment": HomeActions.shared.link = await session.demoCommentLink()
            case "diagram": HomeActions.shared.link = await session.demoDiagramLink()
            default: Launch.follow(0)
            }
            Launch.followOthers()
            Launch.filled = true
            Launch.tellFilled()
            if Launch.startSync { _ = await session.startSyncing() }
          } else if Launch.local, session.phase == .welcome {
            await session.startLocal()
          }
        }
        // @feature:views.url-links
        .onContinueUserActivity(NSUserActivityTypeBrowsingWeb) {
          if let url = $0.webpageURL { HomeActions.shared.link = url }
        }
        // A list widget on the lock screen.
        // @feature:capture.list-widget
        .onOpenURL {
          if let (place, store) = GlancePlace.linked($0) {
            HomeActions.shared.wanted = .place(place, of: store)
          }
        }
        .onChange(of: scene, initial: true) { if scene != .inactive { session.visible(scene == .active) } }
        // A list widget was put on the home screen, changed or taken away.
        // @feature:capture.list-widget
        .task(id: scene == .active) {
          if scene == .active, let places = await PlacedWidgets.places() { session.glance(at: places) }
        }
        // Midnight, a flight, the clock set: days are told anew.
        .onReceive(
          NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)
        ) { _ in session.tick() }
        .task { Crashes.begin(session) }
        .onChange(of: session.phase, initial: true) {
          if session.phase == .open, let plan = Launch.plan { session.samplePlan(plan) }
        }
        .onChange(of: session.crash) { if session.crash == nil { Crashes.told() } }
        // Shared from an app beside it, or from its own share sheet.
        .onReceive(NotificationCenter.default.publisher(for: Session.shareArrived)) { _ in
          Task { await session.takeShared() }
        }
        .task {
          // Back online: what waited goes out at once.
          for await path in NWPathMonitor() {
            Connection.now(path)
            if path.status == .satisfied { session.online() }
          }
        }
    }
  }
}

/// Files being sent go on for a while after the app is left, or the phone locked: iOS gives the
/// time it has, about half a minute. What isn't through by then is offered again.
@MainActor private final class Finishing {
  private var task = UIBackgroundTaskIdentifier.invalid

  func transfers(_ busy: Bool) { hold(busy, "files") }
  func calendar(_ busy: Bool) { hold(busy, "calendar") }
  func backup(_ busy: Bool) { hold(busy, "backup") }

  private func hold(_ busy: Bool, _ name: String) {
    end()
    guard busy else { return }
    task = UIApplication.shared.beginBackgroundTask(withName: name) { [weak self] in
      MainActor.assumeIsolated { self?.end() }
    }
  }

  private func end() {
    guard task != .invalid else { return }
    UIApplication.shared.endBackgroundTask(task)
    task = .invalid
  }
}

/// A calendar being fetched is finished after the app is left too: cut off by iOS, it would look
/// like its host's fault. A fetch ends itself within 20 seconds.
private struct FinishedCalendars: CalendarNet {
  func get(_ request: CalendarFetch.Request, within time: Double) async throws -> CalendarFetch.Hop {
    let finishing = await Finishing()
    await finishing.calendar(true)
    do {
      let hop = try await CalendarHttp().get(request, within: time)
      await finishing.calendar(false)
      return hop
    } catch {
      await finishing.calendar(false)
      throw error
    }
  }
}

/// How the app was started: the simulator's scripts and UI tests pass arguments
/// (scripts/shots.sh); a phone's home screen passes none.
enum Launch {
  /// `-demo YES`: a throwaway profile with the demo's tasks, apart from the user's.
  static let demo = UserDefaults.standard.bool(forKey: "demo")
  /// The demo's tasks are all there: an import is read against its lists.
  static var filled = !demo
  static func full() async {
    while !filled, !Task.isCancelled { try? await Task.sleep(for: .milliseconds(50)) }
  }
  /// For a UI test, which can't see it: it waits for this name (EnsydoUITests/Heads.swift).
  static func tellFilled() {
    CFNotificationCenterPostNotification(
      CFNotificationCenterGetDarwinNotifyCenter(),
      CFNotificationName("com.ensydo.ios.demo-filled" as CFString), nil, nil, true)
  }
  /// `-demo YES -steps YES`: with Get started, which the demo otherwise goes without.
  static let steps = UserDefaults.standard.bool(forKey: "steps")
  /// `-fresh YES`: a throwaway profile, still to be started.
  static let fresh = UserDefaults.standard.bool(forKey: "fresh")
  /// `-fresh YES -local YES`: started without an account, no task yet.
  static let local = fresh && UserDefaults.standard.bool(forKey: "local")
  /// `-keyboard YES`: as if a keyboard were connected, which the simulator doesn't always say.
  static let keyboard = UserDefaults.standard.bool(forKey: "keyboard")
  /// `-signin YES`: the welcome page with the sign-in open; `signup`, `mailed`, `code`, `forgot`,
  /// `sent` and `unlock` open that step of it.
  static var signIn: String? {
    started ? nil : UserDefaults.standard.string(forKey: "signin")
  }
  /// The start screen was left once: it's a plain one when it comes back (the account deleted).
  static var started = false
  /// `-typedpassword YES`: iOS neither offers a password of its own nor asks to save one, whose sheets
  /// lie over what a UI test types into or taps.
  static let typedPassword = UserDefaults.standard.bool(forKey: "typedpassword")
  /// `-recoverykey YES`: the page a new account's recovery key is shown on, with a made-up one.
  static let sampleKey =
    UserDefaults.standard.bool(forKey: "recoverykey")
    ? "7K2M-9QXD-4HTB-W3RN-E8VC-5YPG-6JZA-T1FS" : nil
  /// `-demo YES -localtasks YES`: the question whether this phone's tasks go into the account.
  static let sampleTasks =
    UserDefaults.standard.bool(forKey: "localtasks")
    ? LocalTasks(counts: .init(tasks: 12, lists: 3, routines: 0)) : nil
  /// `-demo YES -startsync YES`: Start syncing was tapped: the demo's tasks wait beside a log-in.
  static let startSync = UserDefaults.standard.bool(forKey: "startsync")
  /// `-fresh YES -ended YES`: the start screen once the server ended the login that was here.
  static let sampleEnded =
    UserDefaults.standard.bool(forKey: "ended")
    ? URL(string: "https://app.ensydo.com").map { Session.Waiting(server: $0, email: "ana@example.com") }
    : nil
  /// `-guide YES` or `NO`: the guide for someone new. A throwaway profile and a UI test's with a
  /// server go without it.
  static let guide =
    UserDefaults.standard.object(forKey: "guide") == nil
    ? !(demo || fresh || server != nil) : UserDefaults.standard.bool(forKey: "guide")
  /// `-pullhint YES` or `NO`: a page that opens shows that it can be pulled down to Search; else
  /// where the guide may come.
  static let pullHint =
    UserDefaults.standard.object(forKey: "pullhint") == nil
    ? guide : UserDefaults.standard.bool(forKey: "pullhint")
  /// `-settings all -settingssearch <words>`: with its search open.
  static let settingsSearch = UserDefaults.standard.string(forKey: "settingssearch")
  /// `-usageoffer YES`: the question about usage statistics.
  static let usageOffer = UserDefaults.standard.bool(forKey: "usageoffer")
  /// `-synclimit <code>`: the notice of what keeps changes from the server.
  static let syncLimit = UserDefaults.standard.string(forKey: "synclimit")
    .flatMap { SyncLimit(rawValue: $0) }
  /// `-plan trial`, `offer` or `paused`: a made-up plan of that kind.
  static let plan = UserDefaults.standard.string(forKey: "plan")
  /// `-ownnews YES`: the line about a change from another device, with a made-up one.
  static let ownNews = UserDefaults.standard.bool(forKey: "ownnews")
  /// `-crash YES`: as after a crash, with one made up and its report offered;
  /// `-crash sheet`: with that open.
  static let crash = UserDefaults.standard.string(forKey: "crash") != nil
  static let crashSheet = UserDefaults.standard.string(forKey: "crash") == "sheet"
  /// `-slowtoast YES`: what was just done takes its time to leave, for a tap where it passes.
  static let slowToast = UserDefaults.standard.bool(forKey: "slowtoast")
  /// `-plusstays 10`: how many seconds the plus stays up when it shows that it can be dragged.
  static let plusStays = UserDefaults.standard.object(forKey: "plusstays") == nil
    ? Duration.milliseconds(800) : .seconds(UserDefaults.standard.double(forKey: "plusstays"))
  /// `-toast 30`: how many seconds it stays (what the other devices changed too), for a
  /// simulator too slow to tap it in time; the share extension's "Saved" as well.
  static let toast = UserDefaults.standard.object(forKey: "toast") == nil
    ? nil : UserDefaults.standard.double(forKey: "toast")
  /// `-demo YES -slowpages 8`: each page gets its first data that many seconds later.
  static let slowPages = UserDefaults.standard.object(forKey: "slowpages") == nil
    ? nil : Duration.seconds(UserDefaults.standard.double(forKey: "slowpages"))
  /// `-pinch YES`: marks the calendar's hours above the tabs, "hours in view", for a test's fingers:
  /// they go on below the tabs, where a pinch would open one.
  static let pinch = UserDefaults.standard.bool(forKey: "pinch")
  /// `-demo YES -calendarfrom 2027-08-28`: the day the calendar's days begin at.
  static let calendarFrom = demo ? UserDefaults.standard.string(forKey: "calendarfrom") : nil
  /// `-server http://…`: what the sign-in's server field begins with.
  static let server = UserDefaults.standard.string(forKey: "server")
  /// `-reminders YES`: notifications for a throwaway profile too (they'd cover the screenshots).
  static let reminders = UserDefaults.standard.bool(forKey: "reminders")
  /// `-tab lists`, `-tab routines`, `-tab calendar`, `-tab updates`, `-tab completed`, `-tab archive`, `-tab trash`,
  /// `-tab assigned`, `-list Home` (an area or a saved filter too), `-tag garden`,
  /// `-card "Water the plants"` (one on Today): where it opens.
  static let tab = UserDefaults.standard.string(forKey: "tab")
  static let list = UserDefaults.standard.string(forKey: "list")
  static let tag = UserDefaults.standard.string(forKey: "tag")
  static let card = UserDefaults.standard.string(forKey: "card")
  /// `-demo YES -link /settings/tags`: opened with a link to that; `-link comment`: to a comment;
  /// `-link diagram`: to a task with a diagram. `-link comment,/upcoming`: the next one comes when the
  /// UI test says so, with something open already.
  static let links = (UserDefaults.standard.string(forKey: "link") ?? "").split(separator: ",").map(String.init)
  private static var followed = 0
  static func follow(_ at: Int) {
    guard links.indices.contains(at) else { return }
    HomeActions.shared.link = URL(string: "https://app.ensydo.com\(links[at])")
  }
  static func followOthers() {
    guard links.count > 1 else { return }
    let next = Notification.Name("com.ensydo.ios.next-link")
    Session.listen(for: next)
    NotificationCenter.default.addObserver(forName: next, object: nil, queue: .main) { _ in
      MainActor.assumeIsolated {
        followed += 1
        follow(followed)
      }
    }
  }
  /// `-demo YES -routines YES`: the demo with routines too.
  static let routines = UserDefaults.standard.bool(forKey: "routines")
  /// `-tab routines -routinesview week`: how the Routines page is shown; the table without it.
  static let routinesView =
    UserDefaults.standard.string(forKey: "routinesview").flatMap(RoutinesPage.Look.init) ?? .table
  /// `-tab upcoming -upcoming week`: as the calendar (`UpcomingPlace.Part`); the list without it.
  static let upcoming =
    UserDefaults.standard.string(forKey: "upcoming").flatMap(UpcomingPlace.Part.init)
  /// `-tab upcoming -upcoming day -planmode YES`: with Plan mode on.
  static let planMode = UserDefaults.standard.bool(forKey: "planmode")
  /// `-tab routines -newroutine YES`: a new one being made.
  static let newRoutine = UserDefaults.standard.bool(forKey: "newroutine")
  /// `-tab calendar -layers YES`: what the calendar shows; with `-tab routines`, what that page does.
  static let layers = UserDefaults.standard.bool(forKey: "layers")
  /// `-tab lists -newlist YES`: a new list being made.
  static let newList = UserDefaults.standard.bool(forKey: "newlist")
  /// `-tab lists -newfilter YES`: a new saved filter being made.
  static let newFilter = UserDefaults.standard.bool(forKey: "newfilter")
  /// `-routine Read`: that one's details, once it's on Today.
  static let routine = UserDefaults.standard.string(forKey: "routine")
  /// `-when main`, `-when repeats`: that card with a page of its When sheet (`WhenPage`).
  static let when = UserDefaults.standard.string(forKey: "when")
  /// `-add "Buy milk tomorrow"`: a new task being typed.
  static let add = UserDefaults.standard.string(forKey: "add")
  /// `-tab search -search "web"`: with that typed.
  static let search = UserDefaults.standard.string(forKey: "search")

  /// `-list Home -view YES`: with its view options open; Today's without a list.
  static let view = UserDefaults.standard.bool(forKey: "view")
  /// What only Today opens: it's asked for with them, wherever the app was last.
  static var onToday: Bool {
    card != nil || event != nil || routine != nil || add != nil || filter || view
  }
  /// `-list Home -board YES`: as a board, from then on.
  static let board = UserDefaults.standard.bool(forKey: "board")
  /// `-list Home -edit YES`: with its name, icon and colour being edited.
  static let edit = UserDefaults.standard.bool(forKey: "edit")

  /// `-card <title> -tags YES`: its tag sheet.
  static let tags = UserDefaults.standard.bool(forKey: "tags")
  /// `-tab lists -settings account`: the account sheet, or a page of its settings (`SettingsPage`).
  static let settings = UserDefaults.standard.string(forKey: "settings")
  /// `-demo YES -tab lists -settings google -importfile <path>`: with that file picked (the
  /// simulator reads the Mac's), or `-settings pasted -importtext <text>`: with that pasted.
  static let importFile = demo ? UserDefaults.standard.string(forKey: "importfile") : nil
  static let importText = demo ? UserDefaults.standard.string(forKey: "importtext") : nil
  /// `-demo YES -tab lists -settings yourfeedback -feedback YES`: being written, with the picture
  /// at `-feedbackpicture <path>`.
  static let feedback = demo && UserDefaults.standard.bool(forKey: "feedback")
  static let feedbackPicture = demo ? UserDefaults.standard.string(forKey: "feedbackpicture") : nil

  /// `-list Home -share YES`: with its people, link and invitations open. `-routine Read` too,
  /// also in the demo, which has no account to share it from.
  static let share = UserDefaults.standard.bool(forKey: "share")
  /// `-tab lists -areashare <name>`: that area's.
  static let areaShare = UserDefaults.standard.string(forKey: "areashare")
  /// `-invitations YES`: the invitations to shared lists open on the Inbox.
  static let invitations = UserDefaults.standard.bool(forKey: "invitations")
  /// `-card <title> -assign YES`: whom it can be given to.
  static let assign = UserDefaults.standard.bool(forKey: "assign")
  /// `-card <title> -comments YES`: scrolled to its comments.
  static let comments = UserDefaults.standard.bool(forKey: "comments")

  /// `-demo YES -card <title> -attach <path>`: with that file attached (with `-add`: picked on the
  /// new task); `-owntiles YES`: as if iOS made no picture of it.
  static let attach = demo ? UserDefaults.standard.string(forKey: "attach") : nil
  /// With `-attach`: that picture in its editor, at `crop` or `draw`; a drawing just open.
  static let editPicture = demo ? UserDefaults.standard.string(forKey: "editpicture") : nil
  /// `-demo YES -card <title> -composing <text>`: once the notes have the keyboard, that text is in
  /// them as a keyboard for Japanese has it, not finished yet. `-elsewhere <notes>`: meanwhile the
  /// notes become these, as if by another device.
  @MainActor static var composing = demo ? UserDefaults.standard.string(forKey: "composing") : nil
  @MainActor static var elsewhere = demo ? UserDefaults.standard.string(forKey: "elsewhere") : nil
  static let ownTiles = demo && UserDefaults.standard.bool(forKey: "owntiles")

  /// `-event <title>`: that one of today's, open.
  static let event = UserDefaults.standard.string(forKey: "event")
  /// `-settings calendars -calendar <link>`: a calendar by link, if there's none yet.
  static let calendar = UserDefaults.standard.string(forKey: "calendar")
  /// `-settings groups -group <name>`: that group, made if there's none yet; `-groupwith <address,
  /// address>` invites them to a new one.
  static let group = UserDefaults.standard.string(forKey: "group")
  static let groupWith =
    (UserDefaults.standard.string(forKey: "groupwith") ?? "").split(separator: ",").map(String.init)
  /// `-settings agents -agent <name>`: that agent, added if there's none yet.
  static let agent = UserDefaults.standard.string(forKey: "agent")

  /// `-filter YES`: Today with its tag filter open.
  static let filter = UserDefaults.standard.bool(forKey: "filter")

  /// `-list Home -select "Water the plants"`: with that task selected.
  static let select = UserDefaults.standard.string(forKey: "select")

  /// How the pages are shown (`Listing`): a throwaway profile's starts empty and leaves the user's.
  @MainActor static let looks: UserDefaults = {
    guard demo || fresh, let own = UserDefaults(suiteName: "throwaway") else { return .standard }
    own.removePersistentDomain(forName: "throwaway")
    // `-add-demo 2`: after two taps on the plus.
    let said = UserDefaults.standard.volatileDomain(forName: UserDefaults.argumentDomain)
    if said[PlusDemo.key] != nil {
      own.set(UserDefaults.standard.integer(forKey: PlusDemo.key), forKey: PlusDemo.key)
    }
    return own
  }()

  @MainActor static func session() -> Session {
    if demo || fresh {
      let session = told { notices in
        Session(
          keys: MemoryKeys(),
          folder: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString),
          notices: reminders ? notices : nil, calendars: FinishedCalendars(),
          group: Session.group)
      }
      // What's written in a throwaway profile isn't meant for the team.
      session.elsewhere = { _ in NoServer() }
      session.tips.plus = PlusDemo(kept: looks)
      session.hub.late = slowPages
      return session
    }
    // Without its team's prefix no key could be read: such a build mustn't start at all.
    let group = Bundle.main.object(forInfoDictionaryKey: "keychainGroup") as? String
    precondition(
      group?.hasSuffix(".com.ensydo.ios") == true && group != ".com.ensydo.ios",
      "built without the keychain group's prefix")
    let glance = Bundle.main.object(forInfoDictionaryKey: "glanceGroup") as? String
    return told { notices in
      Session(
        keys: Keychain(service: "com.ensydo.ios", group: group),
        folder: URL.applicationSupportDirectory.appendingPathComponent("ensydo"), notices: notices,
        calendars: FinishedCalendars(), group: Session.group,
        widget: Keychain(service: "com.ensydo.ios.glance", group: glance))
    }
  }

  /// The session with iOS's notifications: each has the other.
  @MainActor private static func told(_ make: (Notices) -> Session) -> Session {
    Session.listenForShares()
    #if DEBUG
      Session.tellShares(savedStays: Launch.toast)
    #endif
    let notices = Notices()
    let session = make(notices)
    // Against a server of one's own, feedback goes there too.
    session.feedbackServer = SignInView.firstServer
    notices.session = session
    session.paints = PicturePaint.save
    session.onTransfers = Finishing().transfers
    session.onBackup = Finishing().backup
    session.guide.begins = guide
    session.onGlance = {
      WidgetCenter.shared.reloadTimelines(ofKind: WidgetAsks.today)
      WidgetCenter.shared.reloadTimelines(ofKind: WidgetAsks.list)
    }
    WidgetAsks.tickOff = { [weak session] in await session?.tickOff($0, of: $1) }
    WidgetAsks.fill = { [weak session] in await session?.fill($0, of: $1) }
    WidgetAsks.open = { HomeActions.shared.wanted = $0 }
    // iOS holds its delegate weakly.
    kept = notices
    return session
  }
  @MainActor private static var kept: Notices?
}

/// Trial only: iOS's switches with nothing of ours around them.
private struct PlainSwitches: View {
  @State private var plain = false
  @State private var inside = false
  @State private var open = true
  @State private var taps = 0

  var body: some View {
    Form {
      Toggle("Plain", isOn: $plain).accessibilityIdentifier("plain")
      DisclosureGroup("Group", isExpanded: $open) {
        Toggle("Inside", isOn: $inside).accessibilityIdentifier("inside")
      }
      HStack {
        Text("UIKit")
        Spacer()
        UIKitSwitch()
      }
      Button("Taps \(taps)") { taps += 1 }.accessibilityIdentifier("button")
    }
  }
}

private struct UIKitSwitch: UIViewRepresentable {
  func makeUIView(context: Context) -> UISwitch {
    let it = UISwitch()
    it.accessibilityIdentifier = "uikit"
    return it
  }
  func updateUIView(_: UISwitch, context: Context) {}
}
