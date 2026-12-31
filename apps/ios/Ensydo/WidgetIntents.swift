import AppIntents
import EnsydoGlance
import OSLog

/// What the widgets' buttons ask of the app. In the app and in the widget: the widget makes
/// them, the app carries them out, for only it may open its store.
// @feature:capture.today-widget
@MainActor
enum WidgetAsks {
  /// The widget's name with iOS.
  nonisolated static let today = "today"
  /// The list widget's.
  nonisolated static let list = "list"
  /// And the control's.
  nonisolated static let add = "new-task"

  enum Place: Equatable {
    case today, newTask
    case task(String, of: String)
    /// The page a list widget is of, and a new task into it.
    case place(GlancePlace, of: String)
    case add(GlancePlace, of: String)
  }

  /// What the app left for the widgets.
  nonisolated static var book: GlanceBook {
    GlanceBook(
      Keychain(
        service: "com.ensydo.ios.glance",
        group: Bundle.main.object(forInfoDictionaryKey: "glanceGroup") as? String))
  }
  /// Set by the app as it starts.
  static var tickOff: (@MainActor (Glance.Tick, _ store: String) async -> Void)?
  static var open: (@MainActor (Place) -> Void)?
  static var fill: (@MainActor (GlancePlace, _ store: String) async -> Void)?
}

/// A task's box. iOS runs a `LiveActivityIntent` in the app's process, which it starts for it in the
/// background; any other intent of a widget would run in the widget's.
/// https://developer.apple.com/documentation/appintents/liveactivityintent
struct TickOffIntent: LiveActivityIntent {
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
struct OpenTodayIntent: AppIntent {
  static let title: LocalizedStringResource = "Open Today"
  static let isDiscoverable = false
  static let openAppWhenRun = true

  @MainActor func perform() async throws -> some IntentResult {
    WidgetAsks.open?(.today)
    return .result()
  }
}

/// The widget's plus.
struct NewTaskIntent: AppIntent {
  static let title: LocalizedStringResource = "New task"
  static let isDiscoverable = false
  static let openAppWhenRun = true

  @MainActor func perform() async throws -> some IntentResult {
    WidgetAsks.open?(.newTask)
    return .result()
  }
}

/// A task's name.
struct OpenTaskIntent: AppIntent {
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

/// The control's, in Control Center, on the lock screen or on the Action button. iOS opens an app
/// from a control only by an `OpenIntent`, which has to say what it opens.
/// https://developer.apple.com/documentation/widgetkit/creating-controls-to-perform-actions-across-the-system
// @feature:capture.quick-settings-tile
struct AddFromControlIntent: OpenIntent {
  static let title: LocalizedStringResource = "New task"
  static let isDiscoverable = false

  @Parameter(title: "Page") var target: ControlPage

  init() { target = .newTask }

  @MainActor func perform() async throws -> some IntentResult {
    WidgetAsks.open?(.newTask)
    return .result()
  }
}

nonisolated enum ControlPage: String, AppEnum {
  case newTask

  static let typeDisplayRepresentation: TypeDisplayRepresentation = "Page"
  static let caseDisplayRepresentations: [ControlPage: DisplayRepresentation] = [
    .newTask: "New task"
  ]
}
