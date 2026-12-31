import SwiftUI

/// What holding the app's icon offers (Info.plist): it waits here until the pages are there, which
/// after a cold start is a moment later.
// @feature:capture.launcher-shortcuts
@MainActor @Observable final class HomeActions {
  enum Action: String {
    case newTask = "new-task"
    case today
  }

  static let shared = HomeActions()
  var wanted: Action?
  /// The link to a view or task that the app was opened with. It waits for the pages too, and for
  /// signing in.
  // @feature:views.url-links
  var link: URL?

  fileprivate func take(_ item: UIApplicationShortcutItem?) {
    if let action = item.flatMap({ Action(rawValue: $0.type) }) { wanted = action }
  }
}

/// iOS tells the app by its window's delegate, which SwiftUI has no word for.
final class AppDelegate: NSObject, UIApplicationDelegate {
  func application(
    _ application: UIApplication, configurationForConnecting session: UISceneSession,
    options: UIScene.ConnectionOptions
  ) -> UISceneConfiguration {
    // The app was started by it.
    HomeActions.shared.take(options.shortcutItem)
    let scene = UISceneConfiguration(name: nil, sessionRole: session.role)
    scene.delegateClass = WindowDelegate.self
    return scene
  }
}

final class WindowDelegate: NSObject, UIWindowSceneDelegate {
  // The app was running already.
  func windowScene(
    _ windowScene: UIWindowScene, performActionFor shortcutItem: UIApplicationShortcutItem,
    completionHandler: @escaping (Bool) -> Void
  ) {
    HomeActions.shared.take(shortcutItem)
    completionHandler(true)
  }
}
