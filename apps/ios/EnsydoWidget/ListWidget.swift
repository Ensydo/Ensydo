import EnsydoGlance
import SwiftUI
import WidgetKit

/// Any list on the home screen, or the Inbox, Today or Upcoming: chosen as it's added and changed by
/// holding it. As many as one likes, each of its own.
// @feature:capture.list-widget
struct ListWidget: Widget {
  var body: some WidgetConfiguration {
    AppIntentConfiguration(
      kind: WidgetAsks.list, intent: ListWidgetIntent.self, provider: ListProvider()
    ) { entry in
      ListWidgetView(entry: entry)
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .containerBackground(Tone.background, for: .widget)
    }
    .configurationDisplayName("List")
    .description("Your tasks from a list you choose")
    .supportedFamilies([
      .systemSmall, .systemMedium, .systemLarge, .accessoryRectangular, .accessoryCircular,
    ])
    .contentMarginsDisabled()
    .promptsForUserConfiguration()
  }
}

nonisolated struct ListEntry: TimelineEntry {
  nonisolated enum Shown {
    /// No list was chosen yet.
    case unchosen
    case nobody
    case unknown
    case unfilled(of: String)
    case gone
    case lines([GlanceList.Line], count: Int, of: String, clock: String)
  }
  /// The list's icon: a drawing's lines, or an emoji.
  nonisolated enum Mark {
    case drawn([String])
    case emoji(String)
  }
  let date: Date
  let place: GlancePlace?
  let shown: Shown
  var name: String?
  var mark: Mark?
  var color: String?
  /// Nothing can be added to it.
  var viewOnly = false
}

/// Draws what the app left, as `TodayProvider`.
nonisolated struct ListProvider: AppIntentTimelineProvider {
  func placeholder(in context: Context) -> ListEntry { Self.sample }

  func snapshot(for intent: ListWidgetIntent, in context: Context) async -> ListEntry {
    if context.isPreview, intent.place == nil { return Self.sample }
    return entries(of: intent)[0]
  }

  func timeline(for intent: ListWidgetIntent, in context: Context) async -> Timeline<ListEntry> {
    let entries = entries(of: intent)
    if case .unknown = entries[0].shown {
      return Timeline(entries: entries, policy: .after(.now.addingTimeInterval(15 * 60)))
    }
    return Timeline(entries: entries, policy: .never)
  }

  private func entries(of intent: ListWidgetIntent) -> [ListEntry] {
    let now = Date.now
    let book = WidgetAsks.book
    guard let place = intent.place.flatMap({ GlancePlace(id: $0.id) }) else {
      let shown: ListEntry.Shown = book.shown() == .nobody ? .nobody : .unchosen
      return [.init(date: now, place: nil, shown: shown)]
    }
    switch book.shown(place) {
    case .nobody: return [.init(date: now, place: place, shown: .nobody)]
    case .unknown: return [.init(date: now, place: place, shown: .unknown)]
    case .unfilled(let store): return [.init(date: now, place: place, shown: .unfilled(of: store))]
    case .gone: return [.init(date: now, place: place, shown: .gone)]
    case .tasks(let list, let store):
      let here = Calendar.current
      let mark = list.icon.flatMap(Self.mark)
      return list.starts(from: now, in: here).map { at in
        let (lines, count) = list.lines(on: Glance.day(of: at, in: here))
        return .init(
          date: at, place: place,
          shown: .lines(lines, count: count, of: store, clock: list.timeFormat), name: list.name,
          mark: mark, color: list.color, viewOnly: list.viewOnly)
      }
    }
  }

  private static func mark(_ icon: ListIcon) -> ListEntry.Mark? {
    switch icon {
    case .emoji(let emoji): .emoji(emoji)
    case .lucide(let name): (lucide(name) ?? lucide("list")).map(ListEntry.Mark.drawn)
    }
  }

  /// One of the app's icons: from the app this lies in, which has all of them in a file.
  private static func lucide(_ name: String) -> [String]? {
    struct File: Decodable {
      let icons: [String: [String]]
      /// Lucide's old names.
      let aliases: [String: String]?
    }
    let app = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
    guard let data = try? Data(contentsOf: app.appendingPathComponent("lucide.json")),
      let file = try? JSONDecoder().decode(File.self, from: data)
    else { return nil }
    return file.icons[name] ?? file.aliases?[name].flatMap { file.icons[$0] }
  }

  /// For the gallery, where it's chosen.
  private static var sample: ListEntry {
    func row(_ title: String, _ priority: Int = 0) -> GlanceList.Line {
      .task(.init(done: .init(id: title, occ: ""), title: title, priority: priority))
    }
    return .init(
      date: .now, place: nil,
      shown: .lines(
        [
          row(String(localized: "Water the plants")),
          row(String(localized: "Buy bread and milk"), 2),
          row(String(localized: "Pay the electricity bill")),
          row(String(localized: "Pick up the parcel")),
        ], count: 4, of: "", clock: "auto"), name: String(localized: "Home"),
      mark: lucide("house").map(ListEntry.Mark.drawn), color: "green")
  }
}
