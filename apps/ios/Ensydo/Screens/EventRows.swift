import EnsydoKit
import SwiftUI

/// A day's events among the tasks: those over all of it, then the rest by their start, with a
/// line where the time is now, on today.
struct EventRows: View {
  let chips: [EventRow]
  let rows: [EventRow]
  let today: Bool
  /// Of a day whose tasks can be dragged to another: what one gets here.
  var part: DropPart?
  /// Nothing of the day comes below them.
  var last = false
  /// On a board whose tasks are cards, they are too.
  var framed = false

  var body: some View {
    ForEach(chips) { EventRowView(event: $0, framed: framed).takesTask(place($0)).pageRow() }
    ForEach(rows) { event in
      VStack(spacing: 0) {
        if today { NowAbove(event: event, rows: rows, framed: framed) }
        EventRowView(event: event, framed: framed)
      }
      .takesTask(place(event))
      .pageRow()
    }
  }

  private func place(_ event: EventRow) -> TaskPlace? {
    part.map {
      TaskPlace(part: $0, row: event.key, last: last && event.key == (rows.last ?? chips.last)?.key)
    }
  }
}

/// The line for the time now, above the first event still to start.
private struct NowAbove: View {
  let event: EventRow
  let rows: [EventRow]
  let framed: Bool

  var body: some View {
    TimelineView(.everyMinute) { time in
      if rows.next(after: Int64(time.date.timeIntervalSince1970 * 1000)) == event.key {
        Capsule().fill(Tone.today).frame(height: 2)
          .padding(.leading, framed ? 4 : 46).padding(.trailing, framed ? 4 : 16)
          .padding(.bottom, framed ? 6 : 0)
      }
    }
    .accessibilityHidden(true)
  }
}

/// An event's row, like a task's: its calendar's dot in the checkbox's place (hollow when it
/// leaves the time free), a camera for a call, its time at the end. On a card, its calendar's
/// colour is a bar and the time under the title. A tap opens its sheet.
private struct EventRowView: View {
  let event: EventRow
  let framed: Bool
  @Environment(OpenCard.self) private var card

  var body: some View {
    Button { card.event = .init(id: event.key) } label: {
      if framed {
        onCard.background(Tone.cardsCard, in: .rect(cornerRadius: 8, style: .continuous))
      } else {
        row
      }
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .combine)
    .accessibilityAddTraits(.isButton)
    .accessibilityIdentifier("event")
    .pageRow()
  }

  private var row: some View {
    HStack(spacing: 0) {
      mark(Circle()).frame(width: 8, height: 8)
        .padding(.leading, 4).frame(width: 30, alignment: .leading)
      title.lineLimit(1)
      Spacer(minLength: 8)
      camera.padding(.trailing, 8)
      time.layoutPriority(1)
    }
    .opacity(event.past ? 0.55 : 1)
    .padding(.horizontal, 16)
    .frame(minHeight: 44)
    .contentShape(.rect)
  }

  private var onCard: some View {
    HStack(spacing: 8) {
      VStack(alignment: .leading, spacing: 0) {
        title.lineLimit(2).multilineTextAlignment(.leading)
        time
      }
      Spacer(minLength: 0)
      camera
    }
    .padding(.leading, 14)
    .overlay(alignment: .leading) {
      mark(RoundedRectangle(cornerRadius: 2, style: .continuous)).frame(width: 4)
    }
    .opacity(event.past ? 0.55 : 1)
    .padding(.leading, 8).padding(.trailing, 12).padding(.vertical, 8)
    .frame(minHeight: 44)
    .contentShape(.rect)
  }

  private var title: some View {
    Text(event.title.isEmpty ? String(localized: "Untitled") : event.title)
      .type(Typography.rowTitle)
      .foregroundStyle(Tone.foreground)
      .strikethrough(event.past)
  }

  private var time: some View {
    Text(Words.time(event.time)).type(Typography.xs).monospacedDigit()
      .foregroundStyle(Tone.mutedForeground)
      .lineLimit(1)
  }

  @ViewBuilder private var camera: some View {
    if event.joinUrl != nil {
      Glyph(.video, 14).foregroundStyle(Tone.mutedForeground).accessibilityLabel("Video call")
    }
  }

  /// Its calendar's colour.
  @ViewBuilder private func mark(_ shape: some InsettableShape) -> some View {
    let color = Tints.color(event.color)
    if event.free { shape.strokeBorder(color, lineWidth: 1) } else { shape.fill(color) }
  }
}

/// Above events that go under no day's tasks.
struct ScheduleHeading: View {
  var body: some View {
    Heading(
      String(localized: "Schedule"), icon: .calendar, iconColor: Tone.mutedForeground,
      color: Tone.foreground)
  }
}

extension Words {
  /// "09:00–10:00", "until 11:00", "all day".
  static func time(_ time: EventRow.Time) -> String {
    switch time {
    case .allDay: String(localized: "all day")
    case .until(let day, let days, let thisYear):
      String(localized: "until \(last(day, days: days, thisYear: thisYear))")
    case .untilTime(let end): String(localized: "until \(minute(end))")
    case .between(let start, let end): "\(minute(start))–\(minute(end))"
    case .at(let start): minute(start)
    case .from(let start): "\(minute(start))–"
    }
  }

  /// A found one's day and when it starts: "Tomorrow 09:00", "Friday", "3 Dec".
  static func time(_ event: SearchResults.EventHit) -> String {
    let day = routineDay(event.date, days: event.days, thisYear: event.thisYear)
    return event.start.map { "\(day) \(minute($0))" } ?? day
  }

  private static func last(_ day: String, days: Int, thisYear: Bool) -> String {
    // "until tomorrow": small inside the sentence. Before today: an event's details, once it's over.
    switch days {
    case 0: return String(localized: "today")
    case 1: return String(localized: "tomorrow")
    case -1: return String(localized: "yesterday")
    case 2..<7: return dayName(day, days: days)
    default: break
    }
    let form = Date.FormatStyle.dateTime.day().month(.abbreviated)
    return date(day).formatted(thisYear ? form : form.year())
  }

  /// Minutes from midnight, as the phone tells times.
  private static func minute(_ minute: Int) -> String {
    time(String(format: "%02d:%02d", minute / 60 % 24, minute % 60))
  }
}
