import AppIntents
import EnsydoGlance

/// What a list widget is of, as it's chosen on the home screen, and what its buttons ask of the
/// app. In both targets, as WidgetIntents.swift.
// @feature:capture.list-widget
struct ListWidgetIntent: WidgetConfigurationIntent {
  static let title: LocalizedStringResource = "List"
  static let description = IntentDescription("Your tasks from a list you choose")
  /// Only the widget's: it means nothing in Shortcuts.
  static let isDiscoverable = false

  @Parameter(title: "List") var place: PlaceEntity?

  init() {}
}

/// A list, the Inbox, Today or Upcoming.
nonisolated struct PlaceEntity: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "List"
  static let defaultQuery = PlaceQuery()

  /// `GlancePlace.id`: all that iOS keeps of it.
  let id: String
  let name: String
  /// The area it's in, when there are several.
  var area: String?

  var displayRepresentation: DisplayRepresentation {
    if let area { DisplayRepresentation(title: "\(name)", subtitle: "\(area)") } else {
      DisplayRepresentation(title: "\(name)")
    }
  }
}

/// The lists there are, as the app left them for its widgets: this runs without the app.
nonisolated struct PlaceQuery: EntityStringQuery {
  func suggestedEntities() async throws -> [PlaceEntity] { Self.all() }

  func entities(matching string: String) async throws -> [PlaceEntity] {
    Self.all().filter {
      $0.name.localizedStandardContains(string) || $0.area?.localizedStandardContains(string) == true
    }
  }

  /// One that's gone, or not known on a locked phone, stays chosen: the widget says it then.
  func entities(for identifiers: [String]) async throws -> [PlaceEntity] {
    let all = Self.all()
    return identifiers.compactMap { id in
      if let known = all.first(where: { $0.id == id }) { return known }
      return GlancePlace(id: id).map { PlaceEntity(id: $0.id, name: String(localized: "List")) }
    }
  }

  private static func all() -> [PlaceEntity] {
    let book = WidgetAsks.book
    guard book.shown() != .nobody else { return [] }
    let own = [
      PlaceEntity(id: GlancePlace.inbox.id, name: String(localized: "Inbox")),
      PlaceEntity(id: GlancePlace.today.id, name: String(localized: "Today")),
      PlaceEntity(id: GlancePlace.upcoming.id, name: String(localized: "Upcoming")),
    ]
    // The lists aren't known on a locked phone, nor right after an update of the app.
    guard let places = book.places() else { return own }
    return own
      + places.areas.flatMap { area in
        let name =
          area.shared
          ? String(localized: "Shared with you") : area.area ?? String(localized: "Personal")
        return area.lists.map {
          PlaceEntity(
            id: GlancePlace.list($0.id).id,
            name: $0.name.isEmpty ? String(localized: "Untitled") : $0.name,
            area: places.headings ? name : nil)
        }
      }
  }
}

/// The widget's title.
struct OpenPlaceIntent: AppIntent {
  static let title: LocalizedStringResource = "Open a list"
  static let isDiscoverable = false
  static let openAppWhenRun = true

  @Parameter(title: "List") var place: String
  /// Whose it is; empty: nothing is known of it, and the app just opens.
  @Parameter(title: "Account") var store: String

  init() {}
  init(_ place: GlancePlace?, of store: String?) {
    self.place = place?.id ?? ""
    self.store = store ?? ""
  }

  @MainActor func perform() async throws -> some IntentResult {
    if let place = GlancePlace(id: place), !store.isEmpty {
      WidgetAsks.open?(.place(place, of: store))
    }
    return .result()
  }
}

/// Its plus.
struct AddToPlaceIntent: AppIntent {
  static let title: LocalizedStringResource = "New task"
  static let isDiscoverable = false
  static let openAppWhenRun = true

  @Parameter(title: "List") var place: String
  @Parameter(title: "Account") var store: String

  init() {}
  init(_ place: GlancePlace, of store: String) {
    self.place = place.id
    self.store = store
  }

  @MainActor func perform() async throws -> some IntentResult {
    if let place = GlancePlace(id: place) { WidgetAsks.open?(.add(place, of: store)) }
    return .result()
  }
}

/// A widget the app has worked nothing out for yet: only the app may read the tasks, so iOS starts it
/// in the background for this, as for a tick (`TickOffIntent`).
struct ShowListIntent: LiveActivityIntent {
  static let title: LocalizedStringResource = "Show a list"
  static let isDiscoverable = false
  /// Not from a locked phone.
  static let authenticationPolicy = IntentAuthenticationPolicy.requiresAuthentication

  @Parameter(title: "List") var place: String
  @Parameter(title: "Account") var store: String

  init() {}
  init(_ place: GlancePlace, of store: String) {
    self.place = place.id
    self.store = store
  }

  @MainActor func perform() async throws -> some IntentResult {
    guard Bundle.main.bundleIdentifier == "com.ensydo.ios", let place = GlancePlace(id: place)
    else { return .result() }
    await WidgetAsks.fill?(place, store)
    return .result()
  }
}
