import EnsydoKit
import QuartzCore
import SwiftUI

/// Where what the guide points at is on screen.
@Observable
final class GuideMarks {
  static let shared = GuideMarks()
  private(set) var frames: [Guide.Mark: CGRect] = [:]
  @ObservationIgnored private var owners: [Guide.Mark: UUID] = [:]
  /// All there is on screen of what the tip that's tried points at.
  var spots: [UUID: CGRect] = [:]

  func place(_ mark: Guide.Mark, _ who: UUID, _ frame: CGRect) {
    owners[mark] = who
    if frames[mark] != frame { frames[mark] = frame }
  }

  func forget(_ mark: Guide.Mark, _ who: UUID) {
    guard owners[mark] == who else { return }
    owners[mark] = nil
    frames[mark] = nil
  }
}

enum Sheets {
  /// Whether a sheet or an alert is up, besides the first few. UIKit knows of every one, whichever
  /// view opened it.
  static func up(past first: Int = 0) -> Bool {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
    var top = scene?.keyWindow?.rootViewController?.presentedViewController
    for _ in 0..<first { top = top?.presentedViewController }
    return top.map { !$0.isBeingDismissed } ?? false
  }
}

extension View {
  /// Something the guide points at; a task's own only for the one it's about. `beside` is air
  /// around it that isn't part of it. `used`: what it opens is up, so nothing points at it.
  func guideMark(
    _ mark: Guide.Mark, task: String? = nil, beside: EdgeInsets = .init(), used: Bool = false
  ) -> some View {
    modifier(GuideMarked(mark: mark, task: task, beside: beside, used: used))
  }
}

private struct GuideMarked: ViewModifier {
  let mark: Guide.Mark
  let task: String?
  let beside: EdgeInsets
  let used: Bool
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways: Ways?

  /// Measured only while the guide runs.
  private var on: Bool {
    session.guide.running && !used && (task == nil || task == session.guide.taskId)
  }

  func body(content: Content) -> some View {
    content.background {
      if on { Spot(mark: mark).padding(beside) }
      if tips, !used { Spot(mark: nil).padding(beside) }
    }
  }

  /// A tip points at it, or looks for one of them to come to.
  private var tips: Bool {
    guard let ways else { return false }
    return ways.tip?.mark == mark || mark == .row && session.tips.next == .swipe
  }

  private struct Spot: View {
    /// Nil: a tip's.
    let mark: Guide.Mark?
    @State private var who = UUID()
    @State private var frame: CGRect?
    /// A page under another keeps its views: only the one on screen counts.
    @State private var onScreen = false

    var body: some View {
      Color.clear
        .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: {
          frame = $0
          if onScreen { place($0) }
        }
        .onAppear {
          onScreen = true
          if let frame { place(frame) }
        }
        .onDisappear {
          onScreen = false
          if let mark {
            GuideMarks.shared.forget(mark, who)
          } else {
            GuideMarks.shared.spots[who] = nil
          }
        }
        .allowsHitTesting(false)
    }

    private func place(_ frame: CGRect) {
      if let mark {
        GuideMarks.shared.place(mark, who, frame)
      } else {
        GuideMarks.shared.spots[who] = frame
      }
    }
  }
}

/// The guide's bubble over a page or a card: at what the step asks for, once that's in sight and
/// still, and gone as soon as it's done.
// @feature:onboarding.guide
struct GuideHost: View {
  /// The open card's task; nil: over the pages and their bar.
  var card: String?
  /// Something lies over the pages.
  var covered = false
  var browsing = false
  /// Told apart, what's out of sight on one page may be in sight on the next.
  var page = 0
  /// Leads to the task.
  var show: () -> Void = {}
  @Environment(Session.self) private var session
  @Environment(Ways.self) private var ways: Ways?
  @Environment(\.horizontalSizeClass) private var width
  /// The bubble that's up, by its key.
  @State private var up: String?
  @State private var last: Guide.Beat?
  @State private var missing = Guide.Missing.no
  /// A sheet or an alert of a page's own is up.
  @State private var under = false

  private var guide: Guide { session.guide }

  var body: some View {
    let _ = GuideLog.say("host \(card == nil ? "page" : "card") up \(up ?? "-") under \(under) missing \(missing)")
    if guide.running {
      GeometryReader { space in
        let marks = inSight(space)
        let want = bubble(marks, missing)
        let lost = !hidden && bubble(marks, .no) == nil
        ZStack {
          if let want, up == want.key {
            let origin = space.frame(in: .global).origin
            AtMark(at: want.mark.flatMap { marks[$0] }?.offsetBy(dx: -origin.x, dy: -origin.y)) {
              BubbleArrow().opacity(want.mark == nil ? 0 : 1)
              GuideBubble(bubble: want, show: show)
            }
            .transition(.opacity)
          }
        }
        .animation(.easeOut(duration: 0.2), value: up)
        .task(id: want?.key) { await raise(want) }
        .task {
          while !Task.isCancelled {
            let now = isUnder
            if under != now { under = now }
            try? await Task.sleep(for: .milliseconds(300))
          }
        }
        .task(id: "\(guide.beat?.rawValue ?? "") \(page) \(lost)") {
          missing = .no
          guard lost else { return }
          try? await Task.sleep(for: .milliseconds(1200))
          guard !Task.isCancelled else { return }
          missing = .away
          try? await Task.sleep(for: .milliseconds(4800))
          if !Task.isCancelled { missing = .lost }
        }
      }
    }
  }

  private var hidden: Bool {
    // A tip being tried has its own bubble; what was just done and its Undo stand where the bar's do.
    covered || under || ways?.tip != nil
      || card == nil && session.undoable != nil && (guide.beat == .routines || guide.beat == .calendar)
  }

  /// The task's card is a sheet itself.
  private var isUnder: Bool { Sheets.up(past: card == nil ? 0 : 1) }

  private func bubble(_ marks: [Guide.Mark: CGRect], _ missing: Guide.Missing) -> Guide.Bubble? {
    if hidden { return nil }
    let seen = Set(marks.keys)
    return if let card {
      guide.bubble(card: card, seen, missing: missing)
    } else {
      guide.bubble(seen, missing: missing, browsing: browsing)
    }
  }

  /// A moment after the step before, once what it points at keeps still.
  private func raise(_ want: Guide.Bubble?) async {
    guard let want else { return up = nil }
    guard up != want.key else { return }
    up = nil
    if let last, last != want.beat {
      // Ticked off, the tick is seen first.
      try? await Task.sleep(for: .milliseconds(want.beat == .routines ? 1400 : 700))
    }
    var at: CGRect?
    repeat {
      at = want.mark.flatMap { GuideMarks.shared.frames[$0] }
      try? await Task.sleep(for: .milliseconds(450))
      if Task.isCancelled { return }
    } while at != want.mark.flatMap { GuideMarks.shared.frames[$0] }
    under = isUnder
    if under { return }
    last = want.beat
    up = want.key
    if want.mark == .when { guide.showedWhen() }
  }

  /// What's in sight, and where.
  private func inSight(_ space: GeometryProxy) -> [Guide.Mark: CGRect] {
    let room = space.frame(in: .global)
    let bottom = room.maxY + space.safeAreaInsets.bottom
    var seen = GuideMarks.shared.frames.filter { mark, at in
      guard at.width >= 1, at.height >= 1, at.minX >= room.minX - 1, at.maxX <= room.maxX + 1
      else { return false }
      // A row under the page's title or its bar isn't seen.
      let row = mark == .row || mark == .check
      return at.minY >= room.minY + (row ? 60 : 0) && at.maxY <= (row ? bottom - 96 : bottom)
    }
    // iOS doesn't say where a tab stands; wide, its bar is at the top.
    if card == nil, width != .regular {
      seen[.routines] = tab(3, of: 5, room, bottom, space.safeAreaInsets.bottom)
      seen[.browse] = tab(4, of: 5, room, bottom, space.safeAreaInsets.bottom)
    }
    return seen
  }

  private func tab(_ n: CGFloat, of all: CGFloat, _ room: CGRect, _ bottom: CGFloat, _ safe: CGFloat)
    -> CGRect
  {
    if #available(iOS 26, *) {
      // The bar floats: its first and last place this far from the screen's edges.
      let x = room.minX + 62 + (room.width - 124) * n / (all - 1)
      return CGRect(x: x - 34, y: bottom - 83, width: 68, height: 62)
    }
    let place = room.width / all
    return CGRect(x: room.minX + place * n, y: bottom - safe - 49, width: place, height: 49)
  }
}

/// Puts a bubble over what it points at, or under it where there's no room, with its arrow; without
/// a place it's low in the middle.
struct AtMark: Layout {
  let at: CGRect?
  nonisolated func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ())
    -> CGSize
  {
    proposal.replacingUnspecifiedDimensions()
  }

  nonisolated func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    let margin: CGFloat = 12, gap: CGFloat = 10
    let most = min(290, bounds.width - 2 * margin)
    let size = subviews[1].sizeThatFits(.init(width: most, height: nil))
    let target = at ?? CGRect(x: bounds.width / 2, y: bounds.height * 0.7 + size.height / 2, width: 0, height: 0)
    let left = min(max(target.midX - size.width / 2, margin), bounds.width - size.width - margin)
    let over = target.minY - gap - size.height
    let under = over < 0
    let top = under ? min(target.maxY + gap, bounds.height - size.height) : over
    subviews[1].place(
      at: CGPoint(x: bounds.minX + left, y: bounds.minY + max(top, 0)), proposal: .init(size))
    let x = min(max(target.midX, left + 22), left + size.width - 22)
    subviews[0].place(
      at: CGPoint(x: bounds.minX + x, y: bounds.minY + (under ? top : top + size.height)),
      anchor: .center, proposal: .unspecified)
  }
}

struct BubbleArrow: View {
  var body: some View {
    RoundedRectangle(cornerRadius: 2).fill(Tone.primary)
      .frame(width: 12, height: 12).rotationEffect(.degrees(45)).accessibilityHidden(true)
  }
}

struct BubbleCard<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    VStack(alignment: .leading, spacing: 8) { content }
      .padding(.horizontal, 16).padding(.vertical, 12)
      .background(Tone.primary, in: .rect(cornerRadius: Corner.card, style: .continuous))
  }
}

struct BubbleButton: View {
  let name: LocalizedStringKey
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Text(name).type(Typography.label).foregroundStyle(Tone.primary)
        .padding(.horizontal, 14).frame(minHeight: 34)
        .background(
          Tone.primaryForeground, in: .rect(cornerRadius: Corner.control, style: .continuous))
        .padding(.vertical, 5).contentShape(.rect).padding(.vertical, -5)
    }
    .buttonStyle(.plain)
  }
}

private struct GuideBubble: View {
  let bubble: Guide.Bubble
  let show: () -> Void
  @Environment(Session.self) private var session

  var body: some View {
    let _ = GuideLog.say("bubble \(bubble.key)")
    BubbleCard {
      Text(words).type(Typography.row).foregroundStyle(Tone.primaryForeground)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("guide says")
      GuideFoot(beat: bubble.beat) {
        switch bubble.button {
        case .ok: main("Got it") {
          GuideLog.say("ACTION \(bubble.beat)")
          session.guide.ok(bubble.beat)
        }
        case .notYet: main("Not yet") { session.guide.ok(bubble.beat) }
        case .show: main("Show it", show)
        case .none: EmptyView()
        }
      }
    }
    .onAppear { AccessibilityNotification.Announcement(words).post() }
  }

  private func main(_ name: LocalizedStringKey, _ action: @escaping () -> Void) -> some View {
    BubbleButton(name: name, action: action).accessibilityIdentifier("guide ok")
      .onAppear { GuideLog.say("button appears") }.onDisappear { GuideLog.say("button goes") }
  }

  private var words: String {
    switch bubble.says {
    case .welcome: String(localized: "Welcome! What’s on your mind? Write it down here.")
    case .add: String(localized: "Write down what’s on your mind here.")
    case .open: String(localized: "Tap your task to open it.")
    case .when: String(localized: "Change its date, time, repeat or reminder here.")
    case .whenUndated:
      String(localized: "Set a date here, and a time, repeat or reminder if you like.")
    case .more:
      String(
        localized:
          "More is in here: move it to a list, set a deadline or priority, or delete it.")
    case .finish: String(localized: "Done? Tick the box.")
    case .finishRepeating: String(localized: "Done? Tick the box. The next one shows on its day.")
    case .routines:
      String(localized: "Want to keep up a routine, like reading every day? Try Routines.")
    case .calendar: String(localized: "Or see your tasks on a calendar.")
    case .browse:
      String(localized: "Your lists, a calendar and more are all in Browse. Tap it to have a look.")
    case .lost:
      String(
        localized: "Your task is in \(session.guide.task?.listName ?? String(localized: "Inbox")).")
    }
  }
}

/// How far the guide is, and out of it.
private struct GuideFoot<Main: View>: View {
  let beat: Guide.Beat
  @ViewBuilder let main: Main
  @Environment(Session.self) private var session

  var body: some View {
    // Long words or large text: the buttons get a line of their own.
    ViewThatFits(in: .horizontal) {
      HStack(spacing: 4) {
        far.padding(.trailing, 20)
        Spacer(minLength: 0)
        buttons
      }
      VStack(alignment: .leading, spacing: 4) {
        far
        HStack(spacing: 4) { buttons }.frame(maxWidth: .infinity, alignment: .trailing)
      }
    }
    .fixedSize(horizontal: false, vertical: true)
  }

  private var far: some View {
    Text("\(beat.number) of \(Guide.Beat.allCases.count)").type(Typography.xs).monospacedDigit()
      .foregroundStyle(Tone.primaryForeground.opacity(0.8))
  }

  @ViewBuilder private var buttons: some View {
    Button { session.guide.skip() } label: {
      Text("Skip").type(Typography.label).foregroundStyle(Tone.primaryForeground)
        .padding(.horizontal, 12).frame(minHeight: 44).contentShape(.rect)
        .padding(.vertical, -5)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("guide skip")
    main
  }
}

/// The guide's words while the first task is typed: on the sheet itself, as a bubble would lie over
/// the keyboard or the text.
struct GuideTyping: View {
  @Binding var text: String
  /// What its date is, read from the text or picked.
  let when: TaskCard.WhenChip?
  /// Typing rested once: how to save it stays till the text is gone, so the sheet keeps its height.
  @State private var rests = false

  private var blank: Bool { text.allSatisfy(\.isWhitespace) }

  private var words: String {
    if blank { return String(localized: "Add a date too, if it has one.") }
    return if when?.repeat == true {
      String(localized: "It repeats: once you tick it off, the next one shows.")
    } else if when != nil {
      String(localized: "It has a date, so it shows in Today on that day.")
    } else {
      String(localized: "No date, so it stays here in the Inbox. Add one?")
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(blank || !rests ? words : words + " " + String(localized: "Then save it with the button below on the right."))
        .type(Typography.row).foregroundStyle(Tone.primaryForeground)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityIdentifier("guide says")
      if !blank, when == nil {
        Flow(spacing: 6) {
          word(String(localized: "tomorrow"))
          word(String(localized: "fri 5pm"))
          word(String(localized: "every day"))
        }
      }
      GuideFoot(beat: .add) {}
    }
    .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 8)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Tone.primary, in: .rect(cornerRadius: Corner.card, style: .continuous))
    .padding(.horizontal, 12).padding(.bottom, 10)
    .task(id: text) {
      if blank { rests = false }
      guard !blank, !rests else { return }
      try? await Task.sleep(for: .milliseconds(600))
      if !Task.isCancelled { rests = true }
    }
  }

  private func word(_ word: String) -> some View {
    Button { text = text.trimmingCharacters(in: .whitespaces) + " " + word } label: {
      Text(verbatim: word).type(Typography.label).foregroundStyle(Tone.primary)
        .padding(.horizontal, 12).frame(minHeight: 34)
        .background(Tone.primaryForeground, in: .rect(cornerRadius: Corner.control, style: .continuous))
        .padding(.vertical, 5).contentShape(.rect).padding(.vertical, -5)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("guide \(word)")
  }
}

/// TRIAL, never to land.
enum GuideLog {
  static let on = UserDefaults.standard.bool(forKey: "guidelog")
  private static let file: FileHandle? = {
    let path = "/tmp/ensydo-guide.log"
    FileManager.default.createFile(atPath: path, contents: nil)
    return FileHandle(forWritingAtPath: path)
  }()
  static func start() { if on { Guide.trace = { say($0) } } }
  static func say(_ words: String) {
    guard on else { return }
    let line = "\(CACurrentMediaTime()) \(words)\n"
    try? file?.write(contentsOf: Data(line.utf8))
  }
}
