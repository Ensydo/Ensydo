import AppIntents
import EnsydoGlance
import SwiftUI
import WidgetKit

struct TodayView: View {
  let entry: TodayEntry
  @Environment(\.widgetFamily) private var family
  /// How much larger than usual the text is.
  @ScaledMetric(relativeTo: .body) private var scale = 1.0

  private static let title = TypeStyle(
    size: 17, line: 24, weight: .bold, tracking: 0, tabular: false)
  private static let side = 16.0
  private static let ends = 14.0

  private var small: Bool { family == .systemSmall }

  var body: some View {
    GeometryReader { all in
      VStack(spacing: 0) {
        head
        switch entry.shown {
        case .rows(let rows, _, _) where rows.isEmpty: says("Nothing due today")
        case .rows(let rows, let store, let clock):
          let space = max(0, all.size.height - 2 * Self.ends - (28 + 6) * scale)
          let room = room(in: space)
          VStack(spacing: 0) {
            ForEach(rows.prefix(room.rows)) { row in
              TodayRow(row: row, store: store, clock: clock, small: small)
                .frame(height: room.height)
            }
          }
          .padding(.top, 6 * scale)
          Spacer(minLength: 0)
        case .nobody: says("Open Ensydo to log in")
        case .unknown: Spacer(minLength: 0)
        }
      }
      .padding(.vertical, Self.ends)
    }
  }

  /// How many rows there's room for, and how high each is.
  private func room(in space: CGFloat) -> (rows: Int, height: CGFloat) {
    let large = family == .systemLarge
    let rows = max(1, Int(space / ((large ? 39 : 32) * scale)))
    return (rows, min((large ? 39 : 35) * scale, space / CGFloat(rows)))
  }

  private var head: some View {
    HStack(spacing: 0) {
      Button(intent: OpenTodayIntent()) {
        HStack(alignment: .firstTextBaseline, spacing: 7) {
          Text("Today").type(Self.title).foregroundStyle(Tone.foreground)
          if case .rows(let rows, _, _) = entry.shown, !rows.isEmpty {
            // All of them, also those there's no room for.
            Text(rows.count, format: .number).monospacedDigit().type(Typography.row)
              .foregroundStyle(Tone.mutedForeground)
          }
        }
        .lineLimit(1)
        .padding(.leading, Self.side)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .contentShape(.rect)
      }
      .accessibilityAddTraits(.isHeader)
      .accessibilityIdentifier("widget today")
      Button(intent: NewTaskIntent()) {
        Glyph(.add, 24).foregroundStyle(Tone.primaryText).widgetAccentable()
          .padding(.leading, 12).padding(.trailing, Self.side)
          .frame(maxHeight: .infinity)
          .contentShape(.rect)
      }
      .accessibilityLabel("Add task")
      .accessibilityIdentifier("widget add")
    }
    .buttonStyle(.plain)
    .frame(height: 28 * scale)
  }

  private func says(_ words: LocalizedStringKey) -> some View {
    Text(words).type(Typography.body).foregroundStyle(Tone.mutedForeground)
      .multilineTextAlignment(.center)
      .padding(.horizontal, Self.side)
      .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

private struct TodayRow: View {
  let row: Glance.Row
  let store: String
  let clock: String
  let small: Bool
  /// On a locked phone iOS covers the titles; what VoiceOver reads has to go without them too.
  @Environment(\.redactionReasons) private var covered

  private var title: String { row.title.isEmpty ? String(localized: "Untitled") : row.title }
  private var name: String { covered.contains(.privacy) ? String(localized: "Task") : title }

  /// The day of one that's late, else its time.
  private var when: String? {
    guard let due = row.due else { return nil }
    if row.late { return Words.day(due) }
    return due.time.map { Words.time($0, in: Words.locale(clock: clock)) }
  }

  var body: some View {
    HStack(spacing: 0) {
      Button(intent: TickOffIntent(row.done, of: store)) {
        TaskBox(done: false, priority: row.priority)
          .padding(.leading, 16).padding(.trailing, small ? 8 : 10)
          .frame(maxHeight: .infinity)
          .contentShape(.rect)
      }
      .accessibilityLabel("Complete \(name)")
      .accessibilityValue(row.priority > 0 ? "\(Words.priority(row.priority)) priority" : "")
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
