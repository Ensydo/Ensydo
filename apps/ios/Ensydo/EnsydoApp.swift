import EnsydoKit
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
        .onChange(of: scene) { if scene == .active { session.tick() } }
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
  /// `-tab lists`, `-list Home`: where it opens.
  static let tab = UserDefaults.standard.string(forKey: "tab")
  static let list = UserDefaults.standard.string(forKey: "list")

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
