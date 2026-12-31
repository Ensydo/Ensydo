import EnsydoGlance
import SwiftUI
import WidgetKit

struct ListWidgetView: View {
  let entry: ListEntry
  @Environment(\.widgetFamily) private var family

  var body: some View {
    switch family {
    case .accessoryRectangular: LockLines(entry: entry, title: title)
    case .accessoryCircular: LockCount(entry: entry, title: title)
    default:
      GlanceFace(
        title: title, count: entry.count, inside: inside, own: own, name: "list",
        open: OpenPlaceIntent(entry.place, of: store), add: add
      ) {
        // The Inbox's is always its blue.
        EntryMark(
          mark: entry.mark,
          color: entry.place == .inbox
            ? Tone.inbox : entry.color.map { Tints.color($0) } ?? Tone.foreground)
      }
    }
  }

  private var own: Bool { if case .list = entry.place { true } else { false } }

  /// No list's name while there's none to show: signed out, gone, not worked out yet.
  private var title: String {
    switch entry.place {
    case .inbox: String(localized: "Inbox")
    case .today: String(localized: "Today")
    case .upcoming: String(localized: "Upcoming")
    case .list, nil:
      entry.name.map { $0.isEmpty ? String(localized: "Untitled") : $0 }
        ?? String(localized: "List")
    }
  }

  private var store: String? {
    switch entry.shown {
    case .lines(_, _, let store, _), .unfilled(let store): store
    default: nil
    }
  }

  private var add: AddToPlaceIntent? {
    guard let place = entry.place, let store, !entry.viewOnly else { return nil }
    return AddToPlaceIntent(place, of: store)
  }

  private var inside: GlanceFace<EntryMark, OpenPlaceIntent, AddToPlaceIntent>.Inside {
    switch entry.shown {
    case .unchosen: .says("Touch and hold to choose a list")
    case .nobody: .says("Open Ensydo to log in")
    case .unknown: .nothing
    case .unfilled(let store):
      if let place = entry.place {
        .asks("Tap to show your tasks", ShowListIntent(place, of: store))
      } else {
        .nothing
      }
    case .gone: .says("This list is no longer available. Touch and hold to choose another.")
    case .lines(let lines, _, let store, let clock):
      lines.isEmpty
        ? .says("Nothing to do")
        : .lines(lines, of: store, clock: clock, viewOnly: entry.viewOnly)
    }
  }
}

extension ListEntry {
  fileprivate var count: Int { if case .lines(_, let count, _, _) = shown { count } else { 0 } }
  /// The first `most` tasks' names.
  fileprivate func titles(_ most: Int) -> [String] {
    guard case .lines(let lines, _, _, _) = shown else { return [] }
    return lines.lazy.compactMap { line -> String? in
      guard case .task(let row) = line else { return nil }
      return row.title.isEmpty ? String(localized: "Untitled") : row.title
    }.prefix(most).map { $0 }
  }
}

/// The list's icon in its colour.
private struct EntryMark: View {
  let mark: ListEntry.Mark?
  let color: Color
  var size: CGFloat = 20
  @ScaledMetric(relativeTo: .body) private var scale = 1.0

  var body: some View {
    let side = size * scale
    Group {
      switch mark {
      case .emoji(let emoji): Text(emoji).font(.system(size: side * 0.85)).fixedSize()
          .frame(width: side, height: side)
      case .drawn(let lines):
        SVGShape(path: SVGPath.path(lines))
          .stroke(color, style: .init(lineWidth: side / 12, lineCap: .round, lineJoin: .round))
          .frame(width: side, height: side)
      case nil: EmptyView()
      }
    }
    .accessibilityHidden(true)
  }
}

/// On the lock screen: its first two tasks. iOS gives these their colours.
private struct LockLines: View {
  let entry: ListEntry
  let title: String

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 4) {
        Text(title).font(.headline).widgetAccentable().privacySensitive()
        if entry.count > 0 {
          Text(entry.count, format: .number).foregroundStyle(.secondary).layoutPriority(1)
        }
      }
      let titles = entry.titles(2)
      if titles.isEmpty, case .lines = entry.shown {
        Text("Nothing to do").foregroundStyle(.secondary)
      } else {
        ForEach(Array(titles.enumerated()), id: \.offset) { Text($1).privacySensitive() }
      }
    }
    .lineLimit(1)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    .accessibilityElement(children: .combine)
  }
}

/// How many there are.
private struct LockCount: View {
  let entry: ListEntry
  let title: String

  var body: some View {
    ZStack {
      AccessoryWidgetBackground()
      VStack(spacing: 0) {
        EntryMark(mark: entry.mark, color: .primary, size: 16)
        Text(entry.count, format: .number).font(.title2.weight(.semibold)).monospacedDigit()
          .minimumScaleFactor(0.5).lineLimit(1)
      }
      .padding(6)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(title)
    .accessibilityValue("\(entry.count) open")
  }
}
