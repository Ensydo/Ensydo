import AppIntents
import EnsydoGlance
import SwiftUI
import WidgetKit

/// How the home screen's widgets look: what it's of with how many there are and a plus, and below it
/// the tasks there's room for.
struct GlanceFace<Mark: View, Open: AppIntent, Add: AppIntent>: View {
  enum Inside {
    case lines([GlanceList.Line], of: String, clock: String, viewOnly: Bool)
    /// Instead of tasks.
    case says(LocalizedStringKey)
    /// The same, to tap.
    case asks(LocalizedStringKey, ShowListIntent)
    case nothing
  }
  let title: String
  /// All of them, also those there's no room for.
  let count: Int
  let inside: Inside
  /// The title is a person's own, covered on a locked phone.
  var own = false
  let name: String
  let open: Open
  /// Nil: nothing can be added.
  let add: Add?
  @ViewBuilder let mark: Mark

  @Environment(\.widgetFamily) private var family
  /// How much larger than usual the text is.
  @ScaledMetric(relativeTo: .body) private var scale = 1.0

  private static var title: TypeStyle {
    TypeStyle(size: 17, line: 24, weight: .bold, tracking: 0, tabular: false)
  }
  private static var side: CGFloat { 16 }
  private static var ends: CGFloat { 14 }

  var body: some View {
    GeometryReader { all in
      VStack(spacing: 0) {
        head
        switch inside {
        case .lines(let lines, let store, let clock, let viewOnly):
          let space = max(0, all.size.height - 2 * Self.ends - (28 + 6) * scale)
          let (task, heading) = heights(in: space)
          let shown = GlanceList.fitting(lines, in: space + 0.5, task: task, heading: heading)
          VStack(spacing: 0) {
            ForEach(Self.keyed(shown), id: \.id) { one in
              switch one.line {
              case .task(let row):
                GlanceRow(row: row, store: store, clock: clock, viewOnly: viewOnly)
                  .frame(height: task)
              case .section(let name):
                self.heading(
                  name.isEmpty ? String(localized: "Untitled") : name, own: true, heading)
              case .day(let day): self.heading(Words.day(day), heading)
              case .later: self.heading(String(localized: "Later"), heading)
              }
            }
          }
          .padding(.top, 6 * scale)
          Spacer(minLength: 0)
        case .says(let words): says(words)
        case .asks(let words, let intent):
          Button(intent: intent) { says(words).contentShape(.rect) }.buttonStyle(.plain)
        case .nothing: Spacer(minLength: 0)
        }
      }
      .padding(.vertical, Self.ends)
    }
  }

  /// A task by itself, so that it moves up when one above it goes; two headings can say the same.
  private static func keyed(
    _ lines: [GlanceList.Line]
  ) -> [(id: AnyHashable, line: GlanceList.Line)] {
    lines.enumerated().map { at, line in
      if case .task(let row) = line { (AnyHashable(row.id), line) } else { (AnyHashable(at), line) }
    }
  }

  /// How high a task's row is, for as many as there's room for, and a heading.
  private func heights(in space: CGFloat) -> (task: CGFloat, heading: CGFloat) {
    let large = family == .systemLarge
    let rows = max(1, Int(space / ((large ? 39 : 32) * scale)))
    let task = min((large ? 39 : 35) * scale, space / CGFloat(rows))
    return (task, task * 0.75)
  }

  private var head: some View {
    HStack(spacing: 0) {
      Button(intent: open) {
        HStack(spacing: 7) {
          mark
          HStack(alignment: .firstTextBaseline, spacing: 7) {
            Text(title).type(Self.title).foregroundStyle(Tone.foreground).privacySensitive(own)
            if count > 0 {
              Text(count, format: .number).monospacedDigit().type(Typography.row)
                .foregroundStyle(Tone.mutedForeground)
                .layoutPriority(1)
            }
          }
        }
        .lineLimit(1)
        .padding(.leading, Self.side)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .contentShape(.rect)
      }
      .accessibilityAddTraits(.isHeader)
      .accessibilityIdentifier("widget \(name)")
      if let add {
        Button(intent: add) {
          Glyph(.add, 24).foregroundStyle(Tone.primaryText).widgetAccentable()
            .padding(.leading, 12).padding(.trailing, Self.side)
            .frame(maxHeight: .infinity)
            .contentShape(.rect)
        }
        .accessibilityLabel("Add task")
        .accessibilityIdentifier("widget add\(name == "today" ? "" : " \(name)")")
      }
    }
    .buttonStyle(.plain)
    .frame(height: 28 * scale)
  }

  private func heading(_ words: String, own: Bool = false, _ height: CGFloat) -> some View {
    Text(words).type(Typography.label).foregroundStyle(Tone.mutedForeground)
      .privacySensitive(own)
      .lineLimit(1)
      .padding(.horizontal, Self.side).padding(.bottom, 2)
      .frame(maxWidth: .infinity, alignment: .leading)
      .frame(height: height, alignment: .bottom)
      .accessibilityAddTraits(.isHeader)
  }

  private func says(_ words: LocalizedStringKey) -> some View {
    Text(words).type(Typography.body).foregroundStyle(Tone.mutedForeground)
      .multilineTextAlignment(.center)
      .minimumScaleFactor(0.8)
      .padding(.horizontal, Self.side)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

/// A task: its box ticks it off, its name opens it.
struct GlanceRow: View {
  let row: Glance.Row
  let store: String
  let clock: String
  /// Its list is only looked at: no box.
  var viewOnly = false
  @Environment(\.widgetFamily) private var family
  /// On a locked phone iOS covers the titles; what VoiceOver reads has to go without them too.
  @Environment(\.redactionReasons) private var covered

  private var title: String { row.title.isEmpty ? String(localized: "Untitled") : row.title }
  private var name: String { covered.contains(.privacy) ? String(localized: "Task") : title }

  private var small: Bool { family == .systemSmall }

  /// Its day, or its time alone where the day is clear; with its day, its time where there's room.
  private var when: String? {
    guard let due = row.due else { return nil }
    let time = due.time.map { Words.time($0, in: Words.locale(clock: clock)) }
    if row.timeOnly { return time }
    // One that's late says only how old it is.
    return [Words.day(due), row.late ? nil : time].compactMap { $0 }.joined(separator: " ")
  }

  var body: some View {
    HStack(spacing: 0) {
      if viewOnly {
        Color.clear.frame(width: 16)
      } else {
        Button(intent: TickOffIntent(row.done, of: store)) {
          TaskBox(done: false, priority: row.priority)
            .padding(.leading, 16).padding(.trailing, small ? 8 : 10)
            .frame(maxHeight: .infinity)
            .contentShape(.rect)
        }
        .accessibilityLabel("Complete \(name)")
        .accessibilityValue(row.priority > 0 ? "\(Words.priority(row.priority)) priority" : "")
      }
      Button(intent: OpenTaskIntent(row.done.id, of: store)) {
        HStack(spacing: 10) {
          Text(title).italic(row.title.isEmpty)
            .type(small ? Typography.body : Typography.row)
            .foregroundStyle(row.title.isEmpty ? Tone.mutedForeground : Tone.foreground)
            .privacySensitive()
            .frame(maxWidth: .infinity, alignment: .leading)
          if !small, let when {
            Text(when).type(Typography.meta)
              .foregroundStyle(row.late ? Tone.destructive : Tone.mutedForeground)
              .layoutPriority(1)
          }
        }
        .lineLimit(1)
        .padding(.trailing, 16)
        .frame(maxHeight: .infinity)
        .contentShape(.rect)
      }
      .accessibilityLabel("Open \(name)")
      .accessibilityValue(when ?? "")
    }
    .buttonStyle(.plain)
  }
}
