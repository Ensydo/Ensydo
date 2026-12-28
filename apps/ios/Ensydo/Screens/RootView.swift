import EnsydoKit
import SwiftUI

struct RootView: View {
  @Environment(Session.self) private var session
  @Environment(\.scenePhase) private var scenePhase
  @AppStorage(Theme.key) private var theme = Theme.system

  var body: some View {
    Group {
      switch session.phase {
      // The page's colour, not a spinner: it takes a moment, not a wait.
      case .opening: Tone.background.ignoresSafeArea()
      case .welcome: Welcome()
      case .open: Tabs()
      case .failed(let why):
        ContentUnavailableView {
          Label("Ensydo couldn’t open your tasks", systemImage: "lock.trianglebadge.exclamationmark")
        } description: {
          if why == Session.noKey {
            Text(
              "The key to them stayed on the phone they were made on. With an account you can log in again and get them back."
            )
          } else {
            Text("They’re still on this phone. (\(why))")
          }
        } actions: {
          if why == Session.noKey { Button("Start anew") { session.startOver() } }
        }
      }
    }
    .tint(Tone.primaryText)
    .environment(\.locale, Formats.shared.locale)
    .onChange(of: session.settings.shown.model?.timeFormat, initial: true) { _, format in
      Formats.shared.time = format ?? "auto"
    }
    .onChange(of: theme, initial: true) { theme.apply() }
    // At a cold start there may be no window yet when the theme is read.
    .onChange(of: scenePhase) { if scenePhase == .active { theme.apply() } }
  }
}

enum MainTab: Hashable {
  case inbox, today, upcoming, browse, search

  /// Where the app opens.
  static var first: MainTab {
    switch Launch.tab {
    case "lists": .browse
    case "upcoming": .upcoming
    case "inbox": .inbox
    case "search": .search
    default: .today
    }
  }
}

/// What Browse and Search open.
enum Place: Hashable {
  case list(Browse.Place), assigned, tag(String), filter(Browse.Filter)
  case routines, calendar, updates, reminders, completed, archive, trash
}

/// Its page, on a stack of them.
struct PlacePage: View {
  let place: Place
  let hub: ScreenHub
  @Binding var path: [Place]

  var body: some View {
    switch place {
    case .list(let list): ListPage(place: list, hub: hub)
    case .assigned: GatheredView(.assigned, hub: hub)
    case .tag(let tag): GatheredView(.tag(tag), hub: hub)
    case .filter(let filter): GatheredView(.filter(filter.id), filter: filter, hub: hub)
    case .routines: RoutinesView(hub: hub)
    case .calendar: CalendarView(hub: hub)
    case .updates:
      UpdatesPage(hub: hub, part: .forYou) { path.append($0.trashed ? .trash : .list($0.place)) }
    case .reminders:
      UpdatesPage(hub: hub, part: .reminders) { path.append($0.trashed ? .trash : .list($0.place)) }
    case .completed: CompletedView(hub: hub)
    case .archive: BinView(.archive, hub: hub) { path.append(.list($0)) }
    case .trash: BinView(.trash, hub: hub) { _ in }
    }
  }
}

/// A place to go to from another tab.
@Observable
final class OpenPlace {
  var place: Place?
}

extension Updates.List {
  var place: Browse.Place { .init(id: id, name: name, icon: mark.icon, color: mark.color) }
}

private struct Tabs: View {
  @Environment(Session.self) private var session
  @State private var tab = MainTab.first
  @State private var path: [Place] = []
  /// `Launch.list` was opened.
  @State private var placed = false
  @State private var card = OpenCard()
  @State private var routine = OpenRoutine()
  @State private var going = OpenPlace()
  @State private var stack = Stack()

  var body: some View {
    TabView(selection: $tab) {
      Tab(value: MainTab.inbox) {
        NavigationStack {
          if let inbox = session.browse.shown.model?.inbox {
            ListPage(place: inbox, hub: session.hub, root: true)
          } else {
            Tone.background.ignoresSafeArea()
          }
        }
        .tint(Tone.primaryText)
      } label: {
        label("Inbox", .inbox)
      }
      Tab(value: MainTab.today) {
        NavigationStack { TodayView(hub: session.hub) }.tint(Tone.primaryText)
      } label: {
        label("Today", .calendarCheck)
      }
      Tab(value: MainTab.upcoming) {
        NavigationStack { UpcomingView(hub: session.hub) }.tint(Tone.primaryText)
      } label: {
        label("Upcoming", .calendarRange)
      }
      Tab(value: MainTab.browse) {
        NavigationStack(path: $path) {
          BrowseView(tab: $tab, path: $path)
            .navigationDestination(for: Place.self) {
              PlacePage(place: $0, hub: session.hub, path: $path)
            }
        }
        .tint(Tone.primaryText)
      } label: {
        label("Browse", .menu)
      }
      // iOS sets it apart from the others and puts the field where the bar was.
      Tab(value: MainTab.search, role: .search) {
        SearchView(hub: session.hub).tint(Tone.primaryText)
      } label: {
        label("Search", .search)
      }
    }
    // The bar alone: what's on the pages keeps the app's tint.
    .tint(Tone.foreground)
    .environment(card)
    .environment(routine)
    .environment(going)
    .onChange(of: going.place) {
      guard let place = going.place else { return }
      going.place = nil
      tab = .browse
      path = [place]
    }
    .sheet(item: $card.task) {
      TaskCardView(id: $0.id, hub: session.hub).environment(card).says(above: 72)
        .tint(Tone.primaryText)
    }
    .sheet(item: $routine.routine) {
      RoutineSheet(id: $0.id, hub: session.hub).says().tint(Tone.primaryText)
    }
    .says(above: 130)
    .environment(stack)
    // The demo's lists appear one by one while it fills.
    .onChange(of: session.browse.shown.model, initial: true) { _, browse in
      guard !placed, let name = Launch.list,
        let place = Self.place(name, in: browse)
      else { return }
      placed = true
      tab = .browse
      path = [place]
    }
    .onAppear {
      let places: [String: Place] = [
        "routines": .routines, "completed": .completed, "archive": .archive, "trash": .trash,
        "assigned": .assigned, "calendar": .calendar, "updates": .updates, "reminders": .reminders,
      ]
      guard let place = Launch.tag.map(Place.tag) ?? Launch.tab.flatMap({ places[$0] })
      else { return }
      tab = .browse
      path = [place]
    }
  }

  /// A list, an area or a saved filter by its name.
  private static func place(_ name: String, in browse: Browse?) -> Place? {
    guard let browse else { return nil }
    let lists = browse.areas.flatMap(\.lists) + browse.areas.compactMap(\.place)
    return lists.first { $0.name == name }.map(Place.list)
      ?? browse.filters.first { $0.name == name }.map(Place.filter)
  }

  private func label(_ name: LocalizedStringKey, _ icon: Icon) -> some View {
    Label { Text(name) } icon: { icon.image() }
  }
}

extension View {
  /// Says a write that failed, and what was just done with its Undo. On the pages and on every
  /// sheet that writes: only the one in front does, for iOS shows neither from under a sheet.
  func says(above bottom: CGFloat = 20) -> some View { modifier(Says(bottom: bottom)) }
}

/// A window's pages and the sheets over them, the front one last.
@Observable
private final class Stack {
  var open: [UUID] = []
}

private struct Says: ViewModifier {
  @Environment(Session.self) private var session
  @Environment(Stack.self) private var stack
  let bottom: CGFloat
  @State private var id = UUID()
  /// What a tap on a routine asks, while its sheet is open: that sheet is then the one in front.
  @State private var asked: RoutineAsk?

  private var here: Bool { stack.open.last == id }

  private var name: String {
    let place = session.stillShared.flatMap { session.browse.shown.model?.place($0.list) }
    return place.map(\.name).flatMap { $0.isEmpty ? nil : $0 } ?? String(localized: "Untitled")
  }

  func body(content: Content) -> some View {
    content
    .overlay(alignment: .bottom) { if here { UndoToast().padding(.bottom, bottom) } }
    // Again after a page above it in the same sheet went: the place in the stack stays.
    .onAppear { if !stack.open.contains(id) { stack.open.append(id) } }
    .onDisappear { stack.open.removeAll { $0 == id } }
    .onChange(of: session.routineAsk) {
      guard here, let ask = session.routineAsk else { return }
      asked = ask
      session.routineAsk = nil
    }
    .sheet(item: $asked) {
      RoutineAskSheet(ask: $0, hub: session.hub).says().tint(Tone.primaryText)
    }
    .alert(
      "That didn’t work",
      isPresented: .init(
        get: { here && session.problem != nil }, set: { if !$0, here { session.problem = nil } })
    ) {
    } message: {
      Text(Words.problem(session.problem ?? ""))
    }
    .alert(
      "Couldn’t stop sharing “\(name)”",
      isPresented: .init(
        get: { here && session.stillShared != nil }, set: { if !$0, here { session.stillShared = nil } })
    ) {
    } message: {
      if session.stillShared?.inside == true {
        Text("It moved, but some of its people are still in a list inside it.")
      } else {
        Text("It moved, but its people still have it: the server couldn’t be reached.")
      }
    }
  }
}

/// What was just done, with its Undo, for a few seconds.
private struct UndoToast: View {
  @Environment(Session.self) private var session
  @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver

  var body: some View {
    ZStack {
      if let done = session.undoable, let words = Words.undone(done) {
        HStack(spacing: 16) {
          Text(words).foregroundStyle(Tone.stateForeground)
          if done.kind == "doneByYou", case .day(let id, let date, _) = done.routine {
            Button("Change") {
              session.forget(done)
              session.routineAsk = RoutineAsk(id, date, .credit)
            }
            .fontWeight(.semibold)
            .foregroundStyle(Tone.stateForeground)
          }
          Button("Undo") { session.undo(done) }
            .fontWeight(.semibold)
            .foregroundStyle(Tone.stateForeground)
            .accessibilityIdentifier("undo")
        }
        .font(.subheadline)
        .padding(.horizontal, 18)
        .padding(.vertical, 12)
        .background(Tone.state, in: .rect(cornerRadius: Corner.item, style: .continuous))
        .transition(.move(edge: .bottom).combined(with: .opacity))
        .id(done)
        .task(id: done) {
          AccessibilityNotification.Announcement("\(words). Undo").post()
          try? await Task.sleep(for: .seconds(voiceOver ? 20 : 6))
          if !Task.isCancelled { session.forget(done) }
        }
      }
    }
    .animation(.snappy, value: session.undoable)
  }
}

private struct Welcome: View {
  @Environment(Session.self) private var session
  @State private var signingIn = Launch.signIn

  var body: some View {
    VStack(spacing: 14) {
      Spacer()
      Image("Mark").resizable().scaledToFit().frame(width: 108, height: 108)
        .accessibilityHidden(true)
      Text("Ensydo").font(.largeTitle.bold())
      Text("Your tasks, encrypted and yours.\nThey work without an account.")
        .multilineTextAlignment(.center)
        .foregroundStyle(Tone.mutedForeground)
      Spacer()
      Button {
        Task { await session.startLocal() }
      } label: {
        Text("Get started").font(.headline).frame(maxWidth: .infinity).padding(.vertical, 8)
      }
      .buttonStyle(.borderedProminent)
      .buttonBorderShape(.capsule)
      .tint(Tone.primary)
      .accessibilityIdentifier("get started")
      Button("I have an account") { signingIn = true }
        .font(.headline)
        .padding(.vertical, 8)
        .accessibilityIdentifier("sign in")
    }
    .padding(.horizontal, 28)
    .padding(.bottom, 20)
    .frame(maxWidth: 480)
    .frame(maxWidth: .infinity)
    .background(Tone.background.ignoresSafeArea())
    .sheet(isPresented: $signingIn) { SignInView() }
  }
}
