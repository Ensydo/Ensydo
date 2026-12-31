import EnsydoGlance
import SwiftUI
import WidgetKit

/// Today on the home screen: overdue tasks first, ticked off without opening the app.
// @feature:capture.today-widget
struct TodayWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: WidgetAsks.today, provider: TodayProvider()) { entry in
      TodayView(entry: entry)
        // Any larger, and not one task would fit.
        .dynamicTypeSize(...DynamicTypeSize.accessibility2)
        .containerBackground(Tone.background, for: .widget)
    }
    .configurationDisplayName("Today")
    .description("Today’s and overdue tasks, to tick off right here.")
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge])
    // A box can be tapped from the edge on.
    .contentMarginsDisabled()
  }
}

nonisolated struct TodayEntry: TimelineEntry {
  nonisolated enum Shown {
    case nobody
    case unknown
    case rows([Glance.Row], of: String, clock: String)
  }
  let date: Date
  let shown: Shown
}

/// Draws what the app left (`GlanceBook`): now, and by itself as each day begins.
nonisolated struct TodayProvider: TimelineProvider {
  private var book: GlanceBook {
    GlanceBook(
      Keychain(
        service: "com.ensydo.ios.glance",
        group: Bundle.main.object(forInfoDictionaryKey: "glanceGroup") as? String))
  }

  func placeholder(in context: Context) -> TodayEntry { Self.sample }

  func getSnapshot(in context: Context, completion: @escaping (TodayEntry) -> Void) {
    completion(context.isPreview ? Self.sample : entries()[0])
  }

  func getTimeline(in context: Context, completion: @escaping (Timeline<TodayEntry>) -> Void) {
    let entries = entries()
    // The app says when there's something new. Only a phone not unlocked since it started can't be
    // asked yet.
    if case .unknown = entries[0].shown {
      completion(Timeline(entries: entries, policy: .after(.now.addingTimeInterval(15 * 60))))
    } else {
      completion(Timeline(entries: entries, policy: .never))
    }
  }

  private func entries() -> [TodayEntry] {
    let now = Date.now
    switch book.shown() {
    case .nobody: return [.init(date: now, shown: .nobody)]
    case .unknown: return [.init(date: now, shown: .unknown)]
    case .tasks(let glance, let store):
      let here = Calendar.current
      return glance.starts(from: now, in: here).map { at in
        let rows = glance.rows(on: Glance.day(of: at, in: here))
        return .init(date: at, shown: .rows(rows, of: store, clock: glance.timeFormat))
      }
    }
  }

  /// For the gallery, where it's chosen.
  private static var sample: TodayEntry {
    func row(
      _ title: String, _ priority: Int = 0, at time: String? = nil, late: Bool = false
    ) -> Glance.Row {
      let due = DateFact(date: "2026-12-30", time: time, word: late ? .yesterday : .today)
      return .init(
        done: .init(id: title, occ: ""), title: title, priority: priority,
        due: late || time != nil ? due : nil, late: late)
    }
    let rows = [
      row(String(localized: "Water the plants"), late: true),
      row(String(localized: "Call Grandma"), 2, at: "10:00"),
      row(String(localized: "Buy bread and milk")),
      row(String(localized: "Pay the electricity bill"), 3),
      row(String(localized: "Pick up the parcel"), at: "17:30"),
    ]
    return .init(date: .now, shown: .rows(rows, of: "", clock: "auto"))
  }
}
