import EnsydoKit
import SwiftUI

// How routines look (Android's RoutineLook.kt): their colour, a day's mark and their words.

/// A routine's colours: grey marks and a muted icon without one of its own.
struct RoutineInk {
  /// Rings, filled days and pies.
  let mark: Color
  /// On `mark`.
  let on: Color
  let icon: Color

  init(_ color: String?) {
    if let color, !color.isEmpty {
      mark = Tints.color(color)
      on = .white
      icon = mark
    } else {
      mark = Tone.habitNeutral
      on = Tone.habitNeutralOn
      icon = Tone.mutedForeground
    }
  }
}

extension Tone {
  /// A slip, or over the limit.
  static let slip = Tints.color("orange")
}

extension RoutineKind {
  var icon: Icon {
    switch self {
    case .build: .sprout
    case .avoid: .ban
    case .chore: .chore
    }
  }
  var color: Color {
    switch self {
    case .build: Tints.color("green")
    case .avoid: Tints.color("orange")
    case .chore: Tints.color("blue")
    }
  }
  var name: String {
    switch self {
    case .build: String(localized: "routine.do")
    case .avoid: String(localized: "Avoid")
    case .chore: String(localized: "Chore")
    }
  }
}

/// A pie from the top, clockwise.
struct Pie: Shape {
  let fraction: Double
  nonisolated func path(in r: CGRect) -> Path {
    Path { p in
      let middle = CGPoint(x: r.midX, y: r.midY)
      p.move(to: middle)
      p.addArc(
        center: middle, radius: min(r.width, r.height) / 2, startAngle: .degrees(-90),
        endAngle: .degrees(-90 + 360 * min(max(fraction, 0), 1)), clockwise: false)
      p.closeSubpath()
    }
  }
}

/// How a day of a routine's is painted.
struct DayPaint {
  var fill = Color.clear
  var edge: (color: Color, width: CGFloat)?
  var pie: Double?

  init(state: String, pie: Int?, ahead: Bool, ink: RoutineInk, dark: Bool) {
    let quiet = dark ? Tone.input : Tone.foreground.opacity(0.12)
    if ahead, !dark, !["done", "kept", "partial", "slip", "over", "skipped"].contains(state) {
      edge = (Tone.foreground.opacity(0.12), 1)
      return
    }
    switch state {
    case "done", "kept": fill = ink.mark
    case "partial":
      fill = quiet
      self.pie = Double(pie ?? 0) / 360
    case "slip": fill = Tone.slip.opacity(0.45)
    case "over": fill = Tone.slip
    case "skipped", "none": fill = dark ? Tone.outline : Tone.foreground.opacity(0.06)
    case "off": edge = (Tone.border, 1)
    default: fill = quiet
    }
  }
}

/// A day as a round mark: full when it's done, a pie when it's part done, a ring around today.
struct DayMark<Inside: View>: View {
  let state: String
  var pie: Int?
  var ahead = false
  var today = false
  /// A tick on a done day.
  var tick = false
  let ink: RoutineInk
  @ViewBuilder var inside: Inside
  @Environment(\.colorScheme) private var scheme

  private var full: Bool { ["done", "kept", "over"].contains(state) }

  var body: some View {
    let dark = scheme == .dark
    let paint = DayPaint(state: state, pie: pie, ahead: ahead, ink: ink, dark: dark)
    ZStack {
      ZStack {
        Circle().fill(paint.fill)
        if let part = paint.pie { Pie(fraction: part).fill(ink.mark) }
        if let edge = paint.edge { Circle().strokeBorder(edge.color, lineWidth: edge.width) }
      }
      // Today's ring stands clear of a full day.
      .padding(today && !dark && full ? 3 : 0)
      if today {
        Circle().strokeBorder(
          dark ? Tone.foreground.opacity(0.6) : ink.mark, lineWidth: dark ? 1 : full ? 1.5 : 2)
      }
      if tick, state == "done" {
        TickMark().stroke(ink.on, style: .init(lineWidth: 14 / 8, lineCap: .round, lineJoin: .round))
          .frame(width: 14, height: 14)
      }
      inside
    }
    .aspectRatio(1, contentMode: .fit)
  }
}

/// Lucide's check, for what draws it at its own weight.
struct TickMark: Shape {
  nonisolated func path(in r: CGRect) -> Path {
    Path { p in
      p.move(to: CGPoint(x: r.minX + r.width * 4 / 24, y: r.minY + r.height * 12 / 24))
      p.addLine(to: CGPoint(x: r.minX + r.width * 9 / 24, y: r.minY + r.height * 17 / 24))
      p.addLine(to: CGPoint(x: r.minX + r.width * 20 / 24, y: r.minY + r.height * 6 / 24))
    }
  }
}

/// A routine's round box: a pie while it's part done, full with a tick when it is. One to avoid
/// counts its slips in orange and never gets the tick.
struct RoutineCheck: View {
  let kind: RoutineKind
  let done: Bool
  let fraction: Double
  let ink: RoutineInk
  var side: CGFloat = 21
  @ScaledMetric(relativeTo: .body) private var scale = 1.0

  var body: some View {
    let side = side * scale
    let avoid = kind == .avoid
    let color = avoid && fraction > 0 ? Tone.slip : ink.mark
    ZStack {
      if done, !avoid {
        Circle().fill(ink.mark)
        TickMark().stroke(ink.on, style: .init(lineWidth: side / 12, lineCap: .round, lineJoin: .round))
          .frame(width: side * 14 / 21, height: side * 14 / 21)
      } else {
        if fraction > 0 { Pie(fraction: fraction).fill(color.opacity(avoid ? 0.45 : 0.3)) }
        Circle().strokeBorder(color, lineWidth: 2)
      }
    }
    .frame(width: side, height: side)
  }
}

/// A routine's icon on a tile in its colour.
struct RoutineTile: View {
  let icon: ListIcon
  let ink: RoutineInk
  var side: CGFloat = 40
  @Environment(\.colorScheme) private var scheme
  @ScaledMetric(relativeTo: .body) private var scale = 1.0

  var body: some View {
    ListIconView(icon: icon, color: ink.icon, size: side / 2)
      .frame(width: side * scale, height: side * scale)
      .background(
        ink.mark.opacity(scheme == .dark ? 0.12 : 0.08),
        in: .rect(cornerRadius: Corner.tile, style: .continuous))
  }
}

// MARK: Words

extension Words {
  static func number(_ n: Double) -> String {
    n.formatted(.number.grouping(.never).precision(.fractionLength(0...2)))
  }

  /// What's counted, for `n` of it; a word of the user's own as it is.
  static func unit(_ unit: String, _ n: Double) -> String {
    switch unit {
    case "times": n == 1 ? String(localized: "unit.time") : String(localized: "unit.times")
    case "pages": n == 1 ? String(localized: "unit.page") : String(localized: "unit.pages")
    case "glasses": n == 1 ? String(localized: "unit.glass") : String(localized: "unit.glasses")
    case "min": String(localized: "unit.min")
    default: unit
    }
  }

  /// "20 pages", "1 h 30"
  static func amount(_ n: Double, _ unit: String) -> String {
    if unit == "min", n >= 60 {
      let hours = number((n / 60).rounded(.down))
      let rest = n.truncatingRemainder(dividingBy: 60)
      return rest == 0
        ? String(localized: "\(hours) h") : String(localized: "\(hours) h \(number(rest))")
    }
    return "\(number(n)) \(Self.unit(unit, n))"
  }

  /// "10 / 20 pages"
  static func amount(_ n: Double, of need: Double, _ unit: String) -> String {
    "\(unit == "min" && need >= 60 && n >= 60 ? amount(n, unit) : number(n)) / \(amount(need, unit))"
  }

  static func progress(_ progress: RoutineProgress) -> String {
    switch progress {
    case .times(let done, let need): "\(number(done))/\(number(need))"
    case .amount(let done, let need, let unit): amount(done, of: need, unit)
    }
  }

  static func often(_ often: RoutineOften) -> String {
    let n = Int(often.count ?? 0)
    switch often.say {
    case "daily": return String(localized: "Every day")
    case "weekdays": return String(localized: "On weekdays")
    case "twiceADay": return String(localized: "Twice a day")
    case "fewDays": return String(localized: "Every few days")
    case "never": return String(localized: "Never")
    case "everyWeek": return String(localized: "Every week")
    case "everyMonth": return String(localized: "Every month")
    case "timesWeek": return String(localized: "\(n) times a week")
    case "timesMonth": return String(localized: "\(n) times a month")
    case "timesDay": return String(localized: "\(n) times a day")
    case "onDays":
      let days = (often.days ?? []).map { weekday($0) }.joined(separator: ", ")
      return n > 1 ? "\(String(localized: "\(n) times a day")) · \(days)" : days
    case "atMost":
      switch often.per {
      case "week": return String(localized: "At most \(n) times a week")
      case "month": return String(localized: "At most \(n) times a month")
      default: return String(localized: "At most \(n) times a day")
      }
    case "atMostAmount":
      let most = amount(often.amount ?? 0, often.unit ?? "")
      switch often.per {
      case "week": return String(localized: "At most \(most) a week")
      case "month": return String(localized: "At most \(most) a month")
      default: return String(localized: "At most \(most) a day")
      }
    case "every":
      let n = Int(often.n ?? 1)
      let every =
        switch often.unit {
        case "week": String(localized: "Every \(n) weeks")
        case "month": String(localized: "Every \(n) months")
        default: String(localized: "Every \(n) days")
        }
      if often.afterDone == true { return String(localized: "\(every), after it’s done") }
      let scheduled = String(localized: "On schedule")
      return often.onSchedule == true ? "\(every) · \(scheduled)" : every
    default: return ""
    }
  }

  /// "today", "yesterday", "3 days ago"
  static func daysAgo(_ days: Int) -> String {
    let words = RelativeDateTimeFormatter()
    words.dateTimeStyle = .named
    words.locale = Formats.shared.locale
    return words.localizedString(from: DateComponents(day: -days))
  }

  static func look(_ look: RoutinesPage.Look) -> String {
    switch look {
    case .week: String(localized: "Week")
    case .month: String(localized: "Month")
    case .year: String(localized: "Year")
    case .table: String(localized: "Table")
    case .compact: String(localized: "Compact")
    }
  }

  /// What a streak of `n` counts: "days in a row".
  static func inARow(_ n: Double, _ unit: String?) -> String {
    let one = n == 1
    switch unit {
    case "week": return one ? String(localized: "week in a row") : String(localized: "weeks in a row")
    case "month":
      return one ? String(localized: "month in a row") : String(localized: "months in a row")
    case "time": return one ? String(localized: "time in a row") : String(localized: "times in a row")
    default: return one ? String(localized: "day in a row") : String(localized: "days in a row")
    }
  }

  static func due(in days: Int) -> String {
    if days == 0 { return String(localized: "Due today") }
    return days > 0
      ? String(localized: "Due in \(days) days") : String(localized: "\(-days) days overdue")
  }

  /// A day of a routine's: "Yesterday", "Friday", "14 Dec".
  static func routineDay(_ iso: String, days: Int, thisYear: Bool) -> String {
    switch days {
    case 0: String(localized: "Today")
    case 1: String(localized: "Tomorrow")
    case -1: String(localized: "Yesterday")
    case 2...6: date(iso).formatted(.dateTime.weekday(.wide))
    default:
      thisYear ? shortDate(iso) : date(iso).formatted(.dateTime.day().month(.abbreviated).year())
    }
  }

  /// How a day went, for who doesn't see its mark.
  static func routineState(_ state: String, amount: Double? = nil, need: Double? = nil) -> String {
    switch state {
    case "done": String(localized: "done")
    case "partial":
      if let amount, let need {
        String(localized: "\(number(amount)) of \(number(need))")
      } else {
        String(localized: "partly done")
      }
    case "missed": String(localized: "not done")
    case "off": String(localized: "not due")
    case "skipped": String(localized: "skipped")
    case "kept": String(localized: "kept")
    case "slip": String(localized: "slip")
    case "over": String(localized: "over the limit")
    case "overdue": String(localized: "overdue")
    default: String(localized: "not done yet")
    }
  }

  static func name(_ name: String) -> String { name.isEmpty ? String(localized: "Untitled") : name }
  static func names(_ names: [String]) -> String { names.map(name).joined(separator: ", ") }

  /// A sentence of what sharing a routine does.
  static func shares(_ note: RoutineShare.Note) -> String {
    let who = names(note.names ?? [])
    let it = name(note.name ?? "")
    let list = name(note.list ?? "")
    return switch note.part {
    case .loses: String(localized: "\(who) won’t see “\(it)” any more.")
    case .leaves:
      String(
        localized:
          "It moves out of \(list) into its own list with \(who). Its history so far comes along, their check-ins too."
      )
    case .roleMoves:
      String(
        localized:
          "Who does it and who watches counts for all of \(list). So “\(it)” moves out of it into its own list, with \(who). Everyone’s check-ins come along. The rest of \(list) stays as it is."
      )
    case .notInOne: String(localized: "\(it) isn’t in \(list).")
    case .notInMany: String(localized: "\(who) aren’t in \(list).")
    case .ownList:
      String(
        localized:
          "So “\(it)” moves out of it into its own list, with \(who). Everyone’s check-ins come along. The rest of \(list) stays as it is."
      )
    case .sees: String(localized: "\(who) will see it and its history.")
    case .seesNobody:
      String(
        localized:
          "Nobody else is in this list yet: once you share it, its members see the routine and its history."
      )
    case .doesNow: String(localized: "\(who) will do it too, with a check.")
    case .yours: String(localized: "Your check-ins so far come along as yours.")
    case .stays:
      String(
        localized: "It stays in \(name(note.category ?? "")) for you; they file it where they like.")
    case .prefs: String(localized: "Reminders and where it sits on your Routines page stay yours.")
    case .out: String(localized: "Only you will see it. The track you see now comes along.")
    case .watch:
      String(
        localized:
          "\(who) will see “\(it)” and its check-ins in their app. They can’t check in or change it here."
      )
    }
  }
}
