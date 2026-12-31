import EnsydoKit
import SwiftUI

/// Tasks are on this phone and nothing here opens them: its key was lost, or stayed on the phone a
/// backup was made on. Says whose they are and what opens each; nothing is deleted without a tap.
// @feature:app.lost-key
struct LostPage: View {
  /// To the log-in on that server; nil: the usual one.
  let logIn: (URL?) -> Void
  @Environment(Session.self) private var session
  @State private var deleting: LostStore?

  private var stores: [LostStore] { Launch.sampleLost ?? session.lost }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        VStack(alignment: .leading, spacing: 6) {
          Text("This phone can’t open your tasks").type(Typography.title)
            .foregroundStyle(Tone.foreground)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityAddTraits(.isHeader)
          FormText("It lost the key that opens them. Nothing was deleted.")
        }
        .padding(.top, 32)
        ForEach(stores) { store in
          LostCard(
            store: store, whose: store.words(beside: stores), alone: stores.count == 1, logIn: logIn
          ) { deleting = store }
        }
        TextAction("Continue without them") { session.startOver() }
          .frame(maxWidth: .infinity)
          .accessibilityIdentifier("without lost")
      }
      .padding(.horizontal, 16)
      .padding(.bottom, 20)
      .frame(maxWidth: 480)
      .frame(maxWidth: .infinity)
    }
    .disabled(session.signingIn)
    .background(Tone.ground.ignoresSafeArea())
    .deletingLost($deleting)
  }
}

private struct LostCard: View {
  let store: LostStore
  /// Told apart from the others.
  let whose: String
  /// The only one: its button is the page's.
  let alone: Bool
  let logIn: (URL?) -> Void
  let delete: () -> Void
  @Environment(Session.self) private var session
  @State private var key = ""
  @State private var problem: LostStore.Problem?
  @State private var busy = false
  @FocusState private var focus: String?

  var body: some View {
    FormCard {
      LostWords(store: store)
      switch store.whose {
      case .local:
        if store.opens {
          FormField("Recovery key", $key, .key, id: "recovery key", focus: $focus)
            .submitLabel(.go).onSubmit(open)
          FormError(words: problem.map(Self.words))
          FormButton("Unlock", busy: busy, action: open).disabled(key.isEmpty)
            .accessibilityLabel("Unlock: \(whose)")
            .accessibilityIdentifier("open lost")
        }
      case .account(let server):
        WideButton("Log in", quiet: !alone) { logIn(URL(string: server)) }
          .accessibilityLabel("Log in: \(whose)")
          .accessibilityIdentifier("lost log in")
      case .unknown:
        WideButton("Log in", quiet: !alone) { logIn(nil) }
          .accessibilityLabel("Log in: \(whose)")
          .accessibilityIdentifier("lost log in")
      }
      Button(action: delete) {
        Text("Delete this data…").type(Typography.bodyMedium).foregroundStyle(Tone.destructive)
          .frame(maxWidth: .infinity, minHeight: ControlSize.control).contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Delete: \(whose)")
      .accessibilityIdentifier("delete lost")
    }
  }

  private func open() {
    guard !key.isEmpty, !busy else { return }
    problem = nil
    focus = nil
    busy = true
    let typed = key
    Task {
      // Nil: the app is open, and this page gone.
      problem = await session.bringBack(store.id, recoveryKey: typed)
      busy = false
    }
  }

  private static func words(_ problem: LostStore.Problem) -> String {
    switch problem {
    case .wrong: String(localized: "That isn’t the recovery key of these tasks.")
    case .closed: String(localized: "These tasks can’t be opened.")
    case .occupied:
      String(localized: "Other tasks are in use on this phone. Log out or delete those first.")
    case .notNow: String(localized: "That didn’t work just now. Try again.")
    }
  }
}

/// Whose they are, when they were last used, and what opens them.
private struct LostWords: View {
  let store: LostStore

  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(verbatim: store.words).type(Typography.rowMedium).foregroundStyle(Tone.foreground)
      Text(verbatim: store.used).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
      FormText(how).padding(.top, 4)
    }
    .fixedSize(horizontal: false, vertical: true)
    .accessibilityElement(children: .combine)
  }

  private var how: LocalizedStringKey {
    switch store.whose {
    case .local:
      store.opens
        ? "Your recovery key opens them."
        : "Their recovery key was never saved, so nothing can open them."
    case .account:
      store.opens
        ? "Log in again to open them, with changes that hadn’t synced yet."
        : "Log in again to get everything that was synced. Changes that weren’t can’t be opened."
    case .unknown:
      "If you had an account, log in again to get everything that was synced. The rest can’t be opened."
    }
  }
}

/// In Backup & export, while something else is open: what's here, and deleting it.
// @feature:app.lost-key
struct LostGroup: View {
  @Environment(Session.self) private var session
  @State private var deleting: LostStore?

  private var stores: [LostStore] { Launch.sampleLost ?? session.lost }

  var body: some View {
    if !stores.isEmpty {
      SettingsGroup(
        "Tasks this phone can’t open",
        hint: stores.contains(where: session.isMine)
          ? "This phone lost the key to these. To try again to open your account’s, log out, keep them and log in again."
          : "This phone lost the key to these. You can open them from the start screen, when nobody is logged in."
      ) {
        ForEach(stores) { store in
          HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 0) {
              Text(verbatim: store.words).foregroundStyle(Tone.foreground)
              Text(verbatim: store.used).type(Typography.meta)
                .foregroundStyle(Tone.mutedForeground)
            }
            .accessibilityElement(children: .combine)
            Spacer(minLength: 0)
            Button { deleting = store } label: {
              Text("Delete").type(Typography.bodyMedium).foregroundStyle(Tone.destructive)
                .frame(minHeight: ControlSize.control).contentShape(.rect)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Delete: \(store.words(beside: stores))")
            .accessibilityIdentifier("delete lost")
          }
        }
      }
      .deletingLost($deleting)
    }
  }
}

extension LostStore {
  fileprivate var words: String {
    switch whose {
    case .local: String(localized: "Without an account")
    case .account(let server):
      String(localized: "Account at \(URL(string: server)?.host() ?? server)")
    case .unknown: String(localized: "Tasks from before")
    }
  }

  fileprivate var used: String { String(localized: "Last used \(Formats.shared.moment(lastUsed))") }

  /// For a button's name: by when they were used too, where two are called the same.
  fileprivate func words(beside all: [LostStore]) -> String {
    all.count { $0.words == words } > 1 ? "\(words), \(used)" : words
  }
}

extension View {
  /// Asked before one goes for good.
  fileprivate func deletingLost(_ store: Binding<LostStore?>) -> some View {
    modifier(DeletingLost(store: store))
  }

  /// Asked at a log-out: whether what this phone can't open of the same account goes too.
  func leavingLost(_ asked: Binding<Bool>, leave: @escaping (_ goes: Bool) -> Void) -> some View {
    alert("Log out?", isPresented: asked) {
      Button("Log out and keep them") { leave(false) }
      Button("Log out and delete them", role: .destructive) { leave(true) }
      Button("Cancel", role: .cancel) {}
    } message: {
      Text(
        "Tasks of yours are on this phone that it can’t open right now. Kept, your next log-in tries to open them again."
      )
    }
  }

  /// Said once after a log-in that didn't bring the older tasks back.
  func lostSaid(_ session: Session) -> some View { modifier(LostSaid(session: session)) }
}

private struct LostSaid: ViewModifier {
  let session: Session
  @State private var shown = false

  func body(content: Content) -> some View {
    content
      .task(id: session.lostSaid) {
        // Once the log-in's sheet has gone: iOS drops an alert that comes while one leaves.
        guard session.lostSaid != nil, (try? await Task.sleep(for: .seconds(1))) != nil else { return }
        shown = true
      }
      .alert("Your older tasks are still locked", isPresented: $shown) {
        Button("OK") { session.lostHeard() }
      } message: {
        Text(
          "This log-in doesn’t open the tasks this phone kept from before. They’re still here, under Settings › Backup & export."
        )
      }
  }
}

private struct DeletingLost: ViewModifier {
  @Binding var store: LostStore?
  @Environment(Session.self) private var session

  func body(content: Content) -> some View {
    content.alert(
      "Delete this data from this phone?",
      isPresented: Binding { store != nil } set: { if !$0 { store = nil } }, presenting: store
    ) { store in
      Button("Delete", role: .destructive) { session.deleteLost(store.id) }
      Button("Cancel", role: .cancel) {}
    } message: { _ in
      Text("This can’t be undone.")
    }
  }
}
