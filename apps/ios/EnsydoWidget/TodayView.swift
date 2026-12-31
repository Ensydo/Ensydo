import EnsydoGlance
import SwiftUI

struct TodayView: View {
  let entry: TodayEntry

  var body: some View {
    GlanceFace(
      title: String(localized: "Today"), count: count, inside: inside, name: "today",
      open: OpenTodayIntent(), add: NewTaskIntent()
    ) { EmptyView() }
  }

  private var count: Int { if case .rows(let rows, _, _) = entry.shown { rows.count } else { 0 } }

  private var inside: GlanceFace<EmptyView, OpenTodayIntent, NewTaskIntent>.Inside {
    switch entry.shown {
    case .rows(let rows, _, _) where rows.isEmpty: .says("Nothing due today")
    case .rows(let rows, let store, let clock):
      .lines(rows.map(GlanceList.Line.task), of: store, clock: clock, viewOnly: false)
    case .nobody: .says("Open Ensydo to log in")
    case .unknown: .nothing
    }
  }
}
