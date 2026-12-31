import AppIntents
import SwiftUI
import WidgetKit

/// Android's Quick Settings tile: a new task from Control Center, the lock screen or the Action
/// button. The app opens with the new task's sheet; nothing of the person's is on the control.
// @feature:capture.quick-settings-tile
struct NewTaskControl: ControlWidget {
  var body: some ControlWidgetConfiguration {
    StaticControlConfiguration(kind: WidgetAsks.add) {
      ControlWidgetButton(action: AddFromControlIntent()) {
        Label("New task", systemImage: "plus")
      }
    }
    .displayName("New task")
    .description("Opens Ensydo to type a new task.")
  }
}
