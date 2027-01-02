import EnsydoKit
import SwiftUI
import UIKit

/// The routine whose details are open. A row opens them, wherever it stands.
@Observable
final class OpenRoutine {
  struct ID: Identifiable, Hashable { let id: String }
  /// A new one, made where the plus was let go; nil: as if it were tapped.
  struct New: Identifiable, Hashable {
    let id = UUID()
    let spot: RoutineSpot?
  }
  var routine: ID?
  var new: New?
  func open(_ id: String) { routine = ID(id: id) }
  func add(at spot: RoutineSpot?) {
    if UserDefaults.standard.bool(forKey: "probe") { return Probe.run() }
    let hush = UserDefaults.standard.double(forKey: "hush")
    if hush > 0 { Probe.hush(hush) }
    new = New(spot: spot)
  }
}

/// The routines due today as circles above Today's tasks (Android's RoutineCircles): a tap checks
/// one off, its name opens its details, the last one makes a new routine.
struct RoutineCircles: View {
  let routines: [RoutineRow]
  /// `2026-12-23`
  let today: String
  @Environment(Ways.self) private var ways
  @Environment(OpenRoutine.self) private var open
  @Environment(\.dynamicTypeSize) private var type
  @State private var width: CGFloat = 0
  /// The core puts done ones last, but a circle doesn't move under the finger.
  @State private var order: [String] = []

  fileprivate static let gap: CGFloat = 2
  private static let inset: CGFloat = 8

  private var steady: [RoutineRow] {
    let now = Dictionary(routines.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
    let kept = order.compactMap { now[$0] }
    return kept.count == routines.count && order.count == routines.count ? kept : routines
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      RoutinesHeading { ways.tab = .routines }
      ScrollView(.horizontal) {
        HStack(alignment: .top, spacing: Self.gap) {
          let each = pitch - Self.gap
          ForEach(steady) { RoutineCircle(routine: $0, today: today, width: each) }
          NewCircle(width: each)
        }
        .takesPlus(between: steady.count, pitch: pitch, gap: Self.gap, high: 48) {
          RoutineSpot.today(before: $0, of: steady)?.at ?? $0
        } letGo: {
          open.add(at: RoutineSpot.today(before: $0, of: steady)?.spot)
        }
        .padding(.horizontal, Self.inset)
      }
      .scrollIndicators(.hidden)
    }
    .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
    .onChange(of: routines, initial: true) { order = steady.map(\.id) }
    // The names keep room for a second line: what follows stands as far off as after a task.
    .padding(.bottom, -4)
    .pageRow()
  }

  /// How far apart they stand: all that fit share the width; of more than fit, the last one on
  /// screen is cut in half, which says that there are more.
  private var pitch: CGFloat {
    let grow: CGFloat = type >= .xxxLarge ? 1.2 : 1
    let (least, most) = (64 * grow, 84 * grow)
    let count = CGFloat(routines.count + 1)
    let room = width - Self.inset
    guard room > least else { return least }
    if least * count - Self.gap + Self.inset <= room {
      return min(max((room - Self.inset + Self.gap) / count, least), most)
    }
    return room / (max(1, (room / least - 0.5).rounded(.down)) + 0.5)
  }
}

/// "Routines ›": all of them.
private struct RoutinesHeading: View {
  var top: CGFloat = 32
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      HStack(spacing: 4) {
        Text("Routines").type(Typography.listSection).foregroundStyle(Tone.foreground)
        Glyph(.chevronRight, 18).foregroundStyle(Tone.mutedForeground)
      }
      .frame(minHeight: 40)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(.isHeader)
    .accessibilityIdentifier("routines-all")
    .padding(.top, top)
    .padding(.horizontal, 16)
  }
}

/// A ring that fills in the routine's colour round its icon; done, a full circle with a tick.
private struct RoutineCircle: View {
  let routine: RoutineRow
  let today: String
  let width: CGFloat
  @Environment(Session.self) private var session
  @Environment(OpenRoutine.self) private var open
  /// Counted one up: how far it is, for a moment, where the name was.
  @State private var says = false

  private var name: String { Words.name(routine.name) }
  private var avoid: Bool { routine.kind == .avoid }
  private var done: Bool { routine.done && !avoid }
  private var far: String? { routine.progress.map { Words.progress($0) } }

  var body: some View {
    VStack(spacing: 0) {
      circle
        .frame(width: 48, height: 48)
        .contentShape(.circle)
        .onTapGesture(perform: check)
        .onLongPressGesture { open.open(routine.id) }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(Words.ring(name, kind: routine.kind, more: routine.more == true))
        .accessibilityValue(far ?? (done ? String(localized: "notice.done") : ""))
        .accessibilityAddTraits(done ? [.isButton, .isSelected] : .isButton)
        .accessibilityAction(.default, check)
        .accessibilityAction(named: "Open details") { open.open(routine.id) }
        .accessibilityIdentifier("check \(routine.name)")
      Button { open.open(routine.id) } label: {
        CircleName(says ? far ?? name : name, opens: true)
      }
      .buttonStyle(.plain)
      .accessibilityLabel(name)
      .accessibilityIdentifier("open \(routine.name)")
    }
    .frame(width: width)
    .sensoryFeedback(.success, trigger: routine.done) { _, now in now }
    .animation(.easeOut(duration: Seconds.move), value: routine.fraction)
    .animation(.easeOut(duration: Seconds.fade), value: done)
    .task(id: far) {
      guard says else { return }
      try? await Task.sleep(for: .seconds(2))
      if !Task.isCancelled { says = false }
    }
    .onChange(of: far) { _, now in says = now != nil }
  }

  /// One of others' that they only see opens instead.
  private func check() {
    if routine.takesPart {
      session.tap(routine: routine.id, on: today, .ring)
    } else {
      open.open(routine.id)
    }
  }

  private var circle: some View {
    let ink = RoutineInk(routine.color)
    let mark = avoid && routine.fraction > 0 ? Tone.slip : ink.mark
    return ZStack {
      if done {
        Circle().fill(mark)
        TickMark().stroke(ink.on, style: .init(lineWidth: 2.1, lineCap: .round, lineJoin: .round))
          .frame(width: 20, height: 20)
      } else {
        Circle().strokeBorder(Tone.sidebarAccent, lineWidth: 4)
        if routine.fraction > 0 {
          Circle().inset(by: 2)
            .trim(from: 0, to: min(routine.fraction, 1))
            .stroke(mark, style: .init(lineWidth: 4, lineCap: .round))
            .rotationEffect(.degrees(-90))
        }
        ListIconView(icon: .init(stored: routine.icon), color: ink.icon, size: 20)
      }
    }
  }
}

/// What's under a circle, on up to two lines; the arrow says that it opens.
private struct CircleName: View {
  let name: String
  var opens = false

  init(_ name: String, opens: Bool = false) {
    self.name = name
    self.opens = opens
  }

  var body: some View {
    words.type(Typography.xs).multilineTextAlignment(.center).lineLimit(2)
      .foregroundStyle(opens ? Tone.foreground : Tone.mutedForeground)
      .frame(maxWidth: .infinity, minHeight: 36, alignment: .top)
      .padding(.top, 4)
      .contentShape(.rect)
  }

  private var words: Text {
    guard opens else { return Text(name) }
    let arrow = Text(Icon.chevronRight.image(12)).foregroundStyle(Tone.mutedForeground)
    // Stuck to the last word.
    return Text(verbatim: "\(name)\u{2060}") + arrow
  }
}

private struct NewCircle: View {
  let width: CGFloat
  @State private var adding = false
  @Environment(Session.self) private var session

  var body: some View {
    Button { adding = true } label: {
      VStack(spacing: 0) {
        Glyph(.add, 20).foregroundStyle(Tone.mutedForeground)
          .frame(width: 48, height: 48).background(Tone.muted, in: .circle)
        CircleName(String(localized: "routine.new"))
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .frame(width: width)
    .accessibilityLabel("New routine")
    .accessibilityIdentifier("routine-new")
    .sheet(isPresented: $adding) {
      RoutineEditorSheet(session: session).says().tint(Tone.primaryText)
    }
  }
}

/// None due today: that there are none, or what routines are for until that's closed.
struct NoneDue: View {
  /// With a heading's space above it: something is there, or the page's head counts on it.
  let spaced: Bool
  @State private var all: ScreenModel<Tiles>
  @AppStorage("routine-hint-closed", store: Launch.looks) private var closed = false
  @Environment(Ways.self) private var ways
  @Environment(OpenRoutine.self) private var open

  init(hub: ScreenHub, spaced: Bool) {
    self.spaced = spaced
    _all = State(initialValue: ScreenModel(.tiles, hub))
  }

  var body: some View {
    let any = all.shown.model.map { $0.routines > 0 }
    Group {
      if let any, any || !closed {
        VStack(alignment: .leading, spacing: 0) {
          RoutinesHeading(top: spaced ? 32 : 0) { ways.tab = .routines }
          HStack(alignment: .top, spacing: 8) {
            NewCircle(width: 62)
            Group {
              if any {
                Text("Nothing due today")
              } else {
                Text("Read, stretch, take vitamins: small things you tick every day.")
              }
            }
            .type(Typography.body).foregroundStyle(Tone.mutedForeground)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            if !any {
              Button { withAnimation(.snappy) { closed = true } } label: {
                Glyph(.close, 16).foregroundStyle(Tone.mutedForeground)
                  .frame(width: 44, height: 48).contentShape(.rect)
              }
              .buttonStyle(.plain)
              .accessibilityLabel("Hide")
            }
          }
          .takesPlus { open.add(at: nil) }
          .padding(.leading, 8).padding(.trailing, 4)
          .padding(.bottom, -6)
        }
      } else {
        // Something to run the task of.
        Color.clear.frame(height: 1).accessibilityHidden(true)
      }
    }
    .pageRow()
    .task { await all.run() }
  }
}

extension Words {
  /// What a tap on a routine's circle does.
  static func ring(_ name: String, kind: RoutineKind, more: Bool) -> String {
    if kind == .avoid { return String(localized: "Log a slip: \(name)") }
    return more ? String(localized: "One more for \(name)") : String(localized: "Mark \(name) done")
  }
}

/// Trial only.
enum Probe {
  static func run() {
    guard let window = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first
    else { return FocusLog.trial("probe: no window") }
    let field = UITextField(frame: .init(x: 20, y: 120, width: 200, height: 40))
    window.addSubview(field)
    Task { @MainActor in
      var last: Bool?
      for _ in 0..<160 {
        let took = field.becomeFirstResponder()
        if took != last { FocusLog.trial("probe: \(took ? "TAKEN" : "REFUSED"), first \(field.isFirstResponder)") }
        last = took
        if took { break }
        try? await Task.sleep(for: .milliseconds(25))
      }
      try? await Task.sleep(for: .milliseconds(1500))
      field.resignFirstResponder()
      field.removeFromSuperview()
    }
  }

  private static func host() -> NSObject? {
    for name in "UIPeripheralHost,UIKeyboardImpl".split(separator: ",").map(String.init) {
      guard let found = NSClassFromString(name) else { continue }
      let kind = found as AnyObject
      if kind.responds(to: NSSelectorFromString("sharedInstance")) {
        return kind.perform(NSSelectorFromString("sharedInstance"))?.takeUnretainedValue() as? NSObject
      }
    }
    return nil
  }

  private static func set(_ off: Bool) {
    guard let host = host() else { return FocusLog.trial("hush: no host") }
    let two = NSSelectorFromString("setDeactivatedKeyboard:forScene:")
    let three = NSSelectorFromString("setDeactivatedKeyboard:forScene:forSuppressionAssertion:")
    typealias Two = @convention(c) (NSObject, Selector, Bool, AnyObject?) -> Void
    typealias Three = @convention(c) (NSObject, Selector, Bool, AnyObject?, Bool) -> Void
    if host.responds(to: two) {
      unsafeBitCast(host.method(for: two), to: Two.self)(host, two, off, nil)
      FocusLog.trial("hush: \(off) by two")
    } else if host.responds(to: three) {
      unsafeBitCast(host.method(for: three), to: Three.self)(host, three, off, nil, false)
      FocusLog.trial("hush: \(off) by three")
    } else {
      FocusLog.trial("hush: no way")
    }
  }

  static func hush(_ seconds: Double) {
    names()
    Task { @MainActor in
      // iOS's own word after the drop comes in between: said again and again until the time is over.
      let end = CACurrentMediaTime() + seconds
      while CACurrentMediaTime() < end {
        set(true)
        try? await Task.sleep(for: .milliseconds(100))
      }
      set(false)
    }
  }

  private static func names() {
    for name in "UIPeripheralHost,_UIRemoteKeyboards,_UIKeyboardArbiterClient,UIKeyboardSceneDelegate".split(separator: ",").map(String.init) {
      guard let kind = NSClassFromString(name) else { FocusLog.trial("names: no \(name)"); continue }
      var count: UInt32 = 0
      guard let list = class_copyMethodList(kind, &count) else { continue }
      for i in 0..<Int(count) {
        let word = NSStringFromSelector(method_getName(list[i]))
        if word.contains("eactivated") || word.contains("oardDisabled") { FocusLog.trial("names: \(name) \(word)") }
      }
      free(list)
    }
  }
}
