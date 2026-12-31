import AppIntents
import EnsydoGlance
import OSLog

/// What the Today widget's buttons ask of the app. In the app and in the widget: the widget makes
/// them, the app carries them out, for only it may open its store.
// @feature:capture.today-widget
@MainActor
enum WidgetAsks {
  /// The widget's name with iOS.
  nonisolated static let today = "today"

  enum Place: Equatable {
    case today, newTask
    case task(String, of: String)
  }
  /// Set by the app as it starts.
  static var tickOff: (@MainActor (Glance.Tick, _ store: String) async -> Void)?
  static var open: (@MainActor (Place) -> Void)?
}

/// A task's box. iOS runs a `LiveActivityIntent` in the app's process, which it starts for it in the
/// background; any other intent of a widget would run in the widget's.
/// https://developer.apple.com/documentation/appintents/liveactivityintent
nonisolated struct TickOffIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Complete a task"
  /// Only the widget's: it means nothing in Shortcuts.
  static let isDiscoverable = false
  /// Not from a locked phone.
  static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication

  @Parameter(title: "Task") var id: String
  @Parameter(title: "Date") var occ: String
  /// Whose task it is.
  @Parameter(title: "Account") var store: String

  init() {}
  init(_ tick: Glance.Tick, of store: String) {
    id = tick.id
    occ = tick.occ
    self.store = store
  }

  @MainActor func perform() async throws -> some IntentResult {
    let process = Bundle.main.bundleIdentifier ?? ""
    #if DEBUG
      Logger(subsystem: "com.ensydo.ios", category: "widget")
        .notice("tick runs in \(process, privacy: .public)")
    #endif
    // Should it ever run in the widget, the row just stays.
    guard process == "com.ensydo.ios" else { return .result() }
    await WidgetAsks.tickOff?(.init(id: id, occ: occ), store)
    return .result()
  }
}

/// "Today" at the widget's top.
nonisolated struct OpenTodayIntent: AppIntent {
  static let title: LocalizedStringResource = "Open Today"
  static let isDiscoverable = false
  static let openAppWhenRun = true

  @MainActor func perform() async throws -> some IntentResult {
    WidgetAsks.open?(.today)
    return .result()
  }
}

/// The widget's plus.
nonisolated struct NewTaskIntent: AppIntent {
  static let title: LocalizedStringResource = "New task"
  static let isDiscoverable = false
  static let openAppWhenRun = true

  @MainActor func perform() async throws -> some IntentResult {
    WidgetAsks.open?(.newTask)
    return .result()
  }
}

/// A task's name.
nonisolated struct OpenTaskIntent: AppIntent {
  static let title: LocalizedStringResource = "Open a task"
  static let isDiscoverable = false
  static let openAppWhenRun = true

  @Parameter(title: "Task") var id: String
  @Parameter(title: "Account") var store: String

  init() {}
  init(_ id: String, of store: String) {
    self.id = id
    self.store = store
  }

  @MainActor func perform() async throws -> some IntentResult {
    WidgetAsks.open?(.task(id, of: store))
    return .result()
  }
}
