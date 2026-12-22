import EnsydoKit
import SwiftUI

struct RootView: View {
  @Environment(Session.self) private var session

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
          Text("They’re still on this phone. (\(why))")
        }
      }
    }
    .tint(Tone.primaryText)
  }
}

private struct Tabs: View {
  enum Place: Hashable { case today, lists }
  @Environment(Session.self) private var session
  @State private var tab: Place = Launch.tab == "lists" ? .lists : .today
  @State private var path: [Browse.Place] = []
  /// `Launch.list` was opened.
  @State private var placed = false

  var body: some View {
    TabView(selection: $tab) {
      Tab("Today", systemImage: "sun.max", value: Place.today) {
        NavigationStack { TodayView(hub: session.hub) }
      }
      Tab("Lists", systemImage: "square.stack", value: Place.lists) {
        NavigationStack(path: $path) {
          BrowseView(path: $path)
            .navigationDestination(for: Browse.Place.self) { ListPage(place: $0, hub: session.hub) }
        }
      }
    }
    .overlay(alignment: .bottom) { UndoToast().padding(.bottom, 130) }
    .alert(
      "That didn’t work",
      isPresented: .init(get: { session.problem != nil }, set: { if !$0 { session.problem = nil } })
    ) {
    } message: {
      Text(session.problem ?? "")
    }
    // The demo's lists appear one by one while it fills.
    .onChange(of: session.browse.shown.model, initial: true) { _, browse in
      guard !placed, let name = Launch.list,
        let place = browse?.areas.flatMap(\.lists).first(where: { $0.name == name })
      else { return }
      placed = true
      tab = .lists
      path = [place]
    }
  }
}

/// What was just done, with its Undo, for a few seconds.
private struct UndoToast: View {
  @Environment(Session.self) private var session

  var body: some View {
    ZStack {
      if let done = session.undoable, let words = Words.undone(done) {
        HStack(spacing: 16) {
          Text(words).foregroundStyle(Tone.stateForeground)
          Button("Undo") { session.undo(done) }
            .fontWeight(.semibold)
            .foregroundStyle(Tone.stateForeground)
            .accessibilityIdentifier("undo")
        }
        .font(.subheadline)
        .padding(.horizontal, 18)
        .padding(.vertical, 12)
        .background(Tone.state, in: .capsule)
        .transition(.move(edge: .bottom).combined(with: .opacity))
        .id(done.undo)
        .task(id: done.undo) {
          try? await Task.sleep(for: .seconds(5))
          if !Task.isCancelled { session.forget(done) }
        }
      }
    }
    .animation(.snappy, value: session.undoable)
  }
}

private struct Welcome: View {
  @Environment(Session.self) private var session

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
    }
    .padding(.horizontal, 28)
    .padding(.bottom, 20)
    .frame(maxWidth: 480)
    .frame(maxWidth: .infinity)
    .background(Tone.background.ignoresSafeArea())
  }
}
