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

  private var tabs: AnyView {
    AnyView(ViewTabs(choices: Part.allCases.map { ($0, $0.name) }, chosen: $part))
  }

  // @feature:views.upcoming
  // @feature:calendar.views
  var body: some View {
    switch part {
    case .list: UpcomingView(hub: hub, tabs: tabs)
    case .day: CalendarDaysView(hub: hub, count: 1, tabs: tabs).id(Part.day)
    case .days: CalendarDaysView(hub: hub, count: 3, tabs: tabs).id(Part.days)
    case .week: CalendarDaysView(hub: hub, count: 7, tabs: tabs).id(Part.week)
    case .month: CalendarView(hub: hub, tabs: tabs)
    }
  }
}
