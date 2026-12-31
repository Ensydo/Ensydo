import EnsydoGlance
import WidgetKit

/// The list widgets on the home and lock screens.
// @feature:capture.list-widget
nonisolated enum PlacedWidgets {
  /// What they're of; nil: iOS doesn't say.
  static func places() async -> Set<GlancePlace>? {
    await withCheckedContinuation { done in
      // Answers on a thread of its own.
      WidgetCenter.shared.getCurrentConfigurations { result in
        guard let widgets = try? result.get() else { return done.resume(returning: nil) }
        let ids = widgets.filter { $0.kind == WidgetAsks.list }.compactMap {
          $0.widgetConfigurationIntent(of: ListWidgetIntent.self)?.place?.id
        }
        done.resume(returning: Set(ids.compactMap(GlancePlace.init(id:))))
      }
    }
  }
}
