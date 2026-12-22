import EnsydoKit
import Network
import SwiftUI

@main
struct EnsydoApp: App {
  @State private var session = Launch.session()
  @Environment(\.scenePhase) private var scene

  var body: some Scene {
    WindowGroup {
      RootView()
        .environment(session)
        .task {
          await session.start()
          if Launch.demo, session.phase == .welcome {
            await session.startLocal()
            await session.fillDemo()
          }
        }
        .onChange(of: scene) { if scene != .inactive { session.visible(scene == .active) } }
        // Midnight, a flight, the clock set: days are told anew.
        .onReceive(
          NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)
        ) { _ in session.tick() }
        .task {
          // Back online: what waited goes out at once.
          for await path in NWPathMonitor() where path.status == .satisfied { session.online() }
        }
    }
  }
}

/// How the app was started: the simulator's scripts and UI tests pass arguments
/// (scripts/shots.sh); a phone's home screen passes none.
enum Launch {
  /// `-demo YES`: a throwaway profile with the demo's tasks, apart from the user's.
  static let demo = UserDefaults.standard.bool(forKey: "demo")
  /// `-fresh YES`: a throwaway profile, still to be started.
  static let fresh = UserDefaults.standard.bool(forKey: "fresh")
  /// `-signin YES`: the welcome page with the sign-in open.
  static let signIn = UserDefaults.standard.bool(forKey: "signin")
  /// `-tab lists`, `-list Home`, `-card "Water the plants"` (one on Today): where it opens.
  static let tab = UserDefaults.standard.string(forKey: "tab")
  static let list = UserDefaults.standard.string(forKey: "list")
  static let card = UserDefaults.standard.string(forKey: "card")

  @MainActor static func session() -> Session {
    if demo || fresh {
      return Session(
        keys: MemoryKeys(),
        folder: FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString))
    }
    return Session(
      keys: Keychain(service: "com.ensydo.ios"),
      folder: URL.applicationSupportDirectory.appendingPathComponent("ensydo"))
  }
}
