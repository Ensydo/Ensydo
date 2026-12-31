import SwiftUI
import WidgetKit

@main
struct EnsydoWidgets: WidgetBundle {
  var body: some Widget {
    TodayWidget()
    ListWidget()
    NewTaskControl()
  }
}
