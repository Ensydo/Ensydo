import EnsydoKit
import SwiftUI

/// Before there's a profile: start on this device, or log in.
// @feature:onboarding.start-choice
struct StartView: View {
  /// Straight to the log-in there.
  @Binding var logIn: Session.Waiting?
  @Environment(Session.self) private var session
  @State private var flow = SignInFlow(Launch.signIn)
  @State private var restoring = false
  @State private var removing = false
  private var ended: Session.Waiting? { session.loginEnded ?? Launch.sampleEnded }
  /// The server takes new accounts; not before it said so.
  @State private var signUp = false

  var body: some View {
    NavigationStack(path: Binding { flow.path } set: { flow.shown($0, session) }) {
      start
        .toolbarVisibility(.hidden, for: .navigationBar)
        .navigationDestination(for: SignInView.Step.self) { SignInView(step: $0, flow: flow) }
    }
    .onAppear {
      guard logIn != nil else { return }
      // It's what was tapped for: there at once.
      withoutMotion { signIn() }
    }
    .onChange(of: flow.path.isEmpty) { if flow.path.isEmpty { logIn = nil } }
    .sheet(isPresented: $restoring) { RestoreSheet(merge: false) }
    .onDisappear {
      Launch.started = true
      logIn = nil
    }
    .task {
      guard let url = SignInView.url(SignInView.firstServer) else { return }
      signUp = await ServerOffer.ask(url)?.signUp ?? false
    }
  }

  private func signIn() {
    flow.begin(signUp: session.startingSync && ended == nil, again: logIn ?? ended)
  }

  private func withoutMotion(_ change: () -> Void) {
    var still = Transaction()
    still.disablesAnimations = true
    withTransaction(still, change)
  }

  /// As high as the screen; more than that in large text, it scrolls.
  private var start: some View {
    GeometryReader { room in
      ScrollView {
        words
          .padding(.horizontal, 24)
          .padding(.bottom, 20)
          .frame(maxWidth: 464)
          .frame(maxWidth: .infinity, minHeight: room.size.height)
      }
      .scrollBounceBehavior(.basedOnSize)
    }
    // A log-in just given up is still being put away, for a few seconds at most.
    .disabled(session.signingIn && flow.path.isEmpty && !restoring)
    .background(alignment: .topTrailing) {
      Engraving().frame(width: 240, height: 240).offset(x: 64, y: -40).ignoresSafeArea()
    }
    .background(Tone.background.ignoresSafeArea())
  }

  private var words: some View {
    VStack(spacing: 0) {
      Spacer(minLength: 40)
      Image("Mark").resizable().scaledToFit().frame(width: 84, height: 84)
        .accessibilityHidden(true)
      Text(verbatim: "Ensydo").type(Self.name).foregroundStyle(Tone.foreground)
        .padding(.top, 14)
        .accessibilityAddTraits(.isHeader)
      Text("Clear your head.\nEnsydo keeps the list.").type(Self.line)
        .foregroundStyle(Tone.foreground)
        .multilineTextAlignment(.center)
        .padding(.top, 10)
      Spacer(minLength: 40)
      if let left = session.left {
        Group {
          switch left {
          case .loggedOut:
            Text("You’re logged out. The copy of your data on this device was removed.")
          case .deleted: Text("Your account was deleted.")
          }
        }
        .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        .multilineTextAlignment(.center)
        .padding(.bottom, 12)
      }
      if session.startingSync {
        syncing
      } else if let waiting = ended {
        again(waiting)
      } else {
        beginning
      }
    }
  }

  @ViewBuilder private var beginning: some View {
    WideButton("Get started") { Task { await session.startLocal() } }
      .accessibilityIdentifier("get started")
    aside(.safe, "Free, all features, private to this device.")
    WideButton(signUp ? "Log in or create an account" : "Log in", quiet: true, action: signIn)
      .accessibilityIdentifier("sign in")
      .padding(.top, 16)
    quiet("Restore from backup", Tone.mutedForeground, id: "restore") { restoring = true }
    lost
  }

  // @feature:app.lost-key
  @ViewBuilder private var lost: some View {
    if !session.lost.isEmpty {
      quiet("Tasks this phone can’t open", Tone.mutedForeground, id: "lost") { session.showLost() }
    }
  }

  /// Start syncing was tapped: this phone's tasks wait for the account they go into.
  // @feature:sync.start
  @ViewBuilder private var syncing: some View {
    WideButton(signUp ? "Log in or create an account" : "Log in", action: signIn)
      .accessibilityIdentifier("sign in")
    aside(.safe, "Your tasks stay on this phone until your account has them.")
    quiet("Keep using this device only", Tone.foreground, id: "keep local") {
      Task { await session.resumeLocal() }
    }
    .padding(.top, 16)
  }

  /// The server ended the login of the account that was open: what it has here waits for the next.
  @ViewBuilder private func again(_ waiting: Session.Waiting) -> some View {
    Text("You were logged out").type(Typography.bodyMedium).foregroundStyle(Tone.foreground)
      .padding(.bottom, waiting.email.isEmpty ? 16 : 0)
    if !waiting.email.isEmpty {
      Text(verbatim: waiting.email).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        .padding(.bottom, 16)
    }
    WideButton("Log in again", action: signIn)
      .accessibilityIdentifier("sign in")
    aside(.safe, "Your changes are still on this phone and sync after that.")
    quiet("Use without an account", Tone.foreground, id: "get started") {
      Task { await session.startLocal() }
    }
    .padding(.top, 16)
    quiet("Restore from backup", Tone.mutedForeground, id: "restore") { restoring = true }
    lost
    quiet("Remove from this phone", Tone.mutedForeground, id: "remove ended") { removing = true }
      // @feature:account.remove-ended
      .confirmationDialog(
        "Remove this account’s data from this phone?", isPresented: $removing,
        titleVisibility: .visible
      ) {
        Button("Remove from this phone", role: .destructive) {
          Task { await session.removeEnded() }
        }
      } message: {
        Text("Changes that haven’t been synced yet are lost. Everything else stays in the account.")
      }
  }

  private func aside(_ icon: Icon, _ words: LocalizedStringKey) -> some View {
    HStack(spacing: 8) {
      Glyph(icon, 14)
      Text(words).type(Typography.xs).fixedSize(horizontal: false, vertical: true)
    }
    .foregroundStyle(Tone.mutedForeground)
    .padding(.top, 12)
    .accessibilityElement(children: .combine)
  }

  private func quiet(
    _ name: LocalizedStringKey, _ colour: Color, id: String, action: @escaping () -> Void
  ) -> some View {
    Button(action: action) {
      Text(name).type(Typography.bodyMedium).foregroundStyle(colour)
        .frame(maxWidth: .infinity, minHeight: ControlSize.control)
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier(id)
  }

  private static let name = TypeStyle(
    size: 30, line: 33, weight: .semibold, tracking: -0.02, tabular: false)
  private static let line = TypeStyle(
    size: 18, line: 26, weight: .regular, tracking: -0.01, tabular: false)
}

/// The mark stamped into the page: a shade into it, a shadow on its upper edge and light on its
/// lower one.
private struct Engraving: View {
  @Environment(\.colorScheme) private var scheme

  var body: some View {
    let dark = scheme == .dark
    ZStack {
      part(dark ? .white.opacity(0.07) : .white.opacity(0.9), 1.5)
      part(.black.opacity(dark ? 0.35 : 0.11), -1)
      part(Tone.background, 0)
      part(.black.opacity(dark ? 0.1 : 0.04), 0)
    }
    .accessibilityHidden(true)
    .allowsHitTesting(false)
  }

  private func part(_ color: Color, _ down: CGFloat) -> some View {
    SVGShape(path: Self.mark).fill(color, style: FillStyle(eoFill: true)).offset(y: down)
  }

  /// The mark in one colour with its tick cut out (assets/, as the Android app's themed icon).
  private static let mark = SVGPath.path([
    "M13.693,6.242A3.245,3.245 0 0 1 17.807,6.242L28.589,15.071A3.245,3.245 0 0 1 29.777,17.583L29.777,21.917A3.245,3.245 0 0 1 28.589,24.429L17.807,33.258A3.245,3.245 0 0 1 13.693,33.258L2.911,24.429A3.245,3.245 0 0 1 1.723,21.917L1.723,17.583A3.245,3.245 0 0 1 2.911,15.071Z",
    "M10.156,24.802A0.811,0.811 0 0 1 9.858,24.176L9.858,23.102A0.811,0.811 0 0 1 10.156,22.472L11.11,21.69A0.681,0.681 0 0 1 11.973,21.69L15.318,24.432A0.681,0.681 0 0 0 16.182,24.432L24.858,17.326A0.681,0.681 0 0 1 25.721,17.326L26.675,18.105A0.811,0.811 0 0 1 26.97,18.734L26.97,19.808A0.811,0.811 0 0 1 26.675,20.438L16.366,28.88A0.973,0.973 0 0 1 15.134,28.88Z",
  ]).applying(
    CGAffineTransform(scaleX: 24 / 29.048, y: 24 / 29.048).translatedBy(x: -1.226, y: -5.226))
}
