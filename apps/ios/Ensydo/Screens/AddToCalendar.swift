import EnsydoKit
import EventKitUI
import SwiftUI

/// iOS's own sheet for a new event, filled in from a task. It runs outside the app: Ensydo sees
/// none of the calendars and asks for nothing.
// @feature:tasks.add-to-calendar
struct AddToCalendar: UIViewControllerRepresentable {
  let event: TaskEvent
  let done: () -> Void

  func makeCoordinator() -> Coordinator { Coordinator(done) }

  func makeUIViewController(context: Context) -> EKEventEditViewController {
    let store = EKEventStore()
    let new = EKEvent(eventStore: store)
    new.title = event.title
    new.notes = event.notes
    new.isAllDay = event.allDay
    new.startDate = event.start
    new.endDate = event.end
    let sheet = EKEventEditViewController()
    sheet.eventStore = store
    sheet.event = new
    sheet.editViewDelegate = context.coordinator
    return sheet
  }
  func updateUIViewController(_: EKEventEditViewController, context: Context) {}

  final class Coordinator: NSObject, @preconcurrency EKEventEditViewDelegate {
    let done: () -> Void
    init(_ done: @escaping () -> Void) { self.done = done }

    @MainActor func eventEditViewController(
      _: EKEventEditViewController, didCompleteWith _: EKEventEditViewAction
    ) { done() }
  }
}
