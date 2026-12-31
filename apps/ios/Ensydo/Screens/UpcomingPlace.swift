import EnsydoKit
import SwiftUI

/// Upcoming: the list, or the calendar by days or the month. The last one chosen is kept.
struct UpcomingPlace: View {
  nonisolated enum Part: String, CaseIterable {
    case list, day, days, week, month

    var name: String {
      switch self {
      case .list: String(localized: "List")
      case .day: String(localized: "Day")
      case .days: String(localized: "3 days")
      case .week: String(localized: "Week")
      case .month: String(localized: "Month")
      }
    }
  }

  let hub: ScreenHub
  @AppStorage("upcomingPart", store: Launch.looks) private var part = Launch.upcoming ?? .list
  @State private var planning = Planning(on: Launch.planMode)
  /// Shown for now in place of the one chosen: a day, for a task from the month that waits for its
  /// hour.
  @State private var visit: Part?

  private var shown: Part { visit ?? part }

  private var tabs: AnyView {
    AnyView(ViewTabs(choices: Part.allCases.map { ($0, $0.name) }, chosen: chosen))
  }

  private var chosen: Binding<Part> {
    Binding(get: { shown }) { now in
      visit = nil
      part = now
      // The list has no hours.
      if now == .list { planning.turn(false) }
    }
  }

  private var keys: Set<KeyAct> {
    var keys: Set<KeyAct> = [.calendarDay, .calendarDays, .calendarWeek, .calendarMonth, .calendarList]
    if shown != .list { keys.insert(.plan) }
    return keys
  }

  var body: some View {
    page
      .planning(planning, hub: hub)
      // @feature:keys.calendar
      .keys(keys) { act, _ in
        switch act {
        case .calendarDay: chosen.wrappedValue = .day
        case .calendarDays: chosen.wrappedValue = .days
        case .calendarWeek: chosen.wrappedValue = .week
        case .calendarMonth: chosen.wrappedValue = .month
        case .calendarList: chosen.wrappedValue = .list
        case .plan: planning.turn(!planning.on)
        default: break
        }
      }
      .onChange(of: planning.waiting) {
        if planning.waiting != nil, shown == .month { withAnimation(.snappy) { visit = .day } }
      }
  }

  // @feature:views.upcoming
  // @feature:calendar.views
  @ViewBuilder private var page: some View {
    switch shown {
    case .list: UpcomingView(hub: hub, tabs: tabs)
    case .day: CalendarDaysView(hub: hub, count: 1, tabs: tabs).id(Part.day)
    case .days: CalendarDaysView(hub: hub, count: 3, tabs: tabs).id(Part.days)
    case .week: CalendarDaysView(hub: hub, count: 7, tabs: tabs).id(Part.week)
    case .month: CalendarView(hub: hub, tabs: tabs)
    }
  }
}
