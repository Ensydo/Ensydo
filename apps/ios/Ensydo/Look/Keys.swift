import EnsydoKit
import GameController
import OSLog
import SwiftUI
import UIKit

// The keys of a connected keyboard. What a key does where is the kit's (`KeyMap`); here is who
// hears it. A page, the open card and the app itself each say what they can do now (`.keys`), and
// every sheet has its own Escape (`KeyLevel`, part of `.says`). A key that types something is heard
// only while nothing is typed in: by a view without a look, which then has the keyboard.

let trial = Logger(subsystem: "com.ensydo.ios", category: "trial")

extension UIApplication {
  static let hears: Void = {
    if let a = class_getInstanceMethod(UIApplication.self, #selector(sendEvent(_:))),
      let b = class_getInstanceMethod(UIApplication.self, #selector(trialSend(_:)))
    {
      method_exchangeImplementations(a, b)
    }
    // Before it's a press at all.
    for name in ["handleKeyUIEvent:", "handleKeyHIDEvent:"] {
      let selector = NSSelectorFromString(name)
      guard let method = class_getInstanceMethod(UIApplication.self, selector) else {
        trial.notice("no \(name, privacy: .public)")
        continue
      }
      typealias Call = @convention(c) (AnyObject, Selector, UnsafeRawPointer?) -> Void
      let old = unsafeBitCast(method_getImplementation(method), to: Call.self)
      let new: @convention(block) (AnyObject, UnsafeRawPointer?) -> Void = { app, event in
        trial.notice("\(name, privacy: .public)")
        old(app, selector, event)
      }
      method_setImplementation(method, imp_implementationWithBlock(new))
    }
  }()

  @objc fileprivate func trialSend(_ event: UIEvent) {
    if let presses = (event as? UIPressesEvent)?.allPresses {
      for press in presses where press.phase == .began {
        trial.notice("app has key \(press.key?.keyCode.rawValue ?? -1), with \(press.key?.modifierFlags.rawValue ?? 0), first \(String(describing: UIResponder.first.map { type(of: $0) }), privacy: .public)")
      }
    }
    trialSend(event)
  }
}

/// Who does what a key asks for.
@Observable
final class KeyDesk {
  /// The card's come first while it's open, then the page's, then what works on every page.
  enum Level: Int { case app, page, card }

  struct Press: Equatable {
    let act: KeyAct
    /// Whose it is.
    let to: UUID
    /// The task whose card was open.
    let below: String?
    /// The same key again is another press.
    let id = UUID()
  }

  private struct Layer {
    let id: UUID
    let level: Level
    var can: Set<KeyAct>
    /// Not done now, by what's below it neither.
    var blocks: Set<KeyAct>
  }

  private(set) var press: Press?
  /// A field has the keyboard.
  private(set) var typing = false
  @ObservationIgnored private var layers: [Layer] = []
  @ObservationIgnored private var boards: [UUID: (String) -> AddedFrom?] = [:]
  @ObservationIgnored private var saves: (id: UUID, act: () -> Bool)?
  @ObservationIgnored weak var card: OpenCard?

  func set(_ id: UUID, _ level: Level, _ can: Set<KeyAct>, blocks: Set<KeyAct>) {
    let layer = Layer(id: id, level: level, can: can, blocks: blocks)
    if let at = layers.firstIndex(where: { $0.id == id }) {
      layers[at] = layer
    } else {
      layers.append(layer)
    }
  }

  // @feature:keys.title-fields
  /// What Command+Return does in the field being typed in; nil: it's not this one any more.
  func set(_ id: UUID, saves act: (() -> Bool)?) {
    if let act { saves = (id, act) } else if saves?.id == id { saves = nil }
  }

  /// Whether the field had something to do with Command+Return.
  func save() -> Bool { saves?.act() ?? false }

  func drop(_ id: UUID) { layers.removeAll { $0.id == id } }

  func set(_ id: UUID, board: ((String) -> AddedFrom?)?) { boards[id] = board }

  /// Where a new task right below `task` goes, on a board: its columns are the board's own.
  // @feature:keys.new-task
  func below(_ task: String) -> AddedFrom? { boards.values.lazy.compactMap { $0(task) }.first }

  func typing(_ now: Bool) { if typing != now { typing = now } }

  /// The one that does it: the last to come of the first level that can.
  private func layer(for act: KeyAct) -> Layer? {
    let able = layers.enumerated().filter {
      $0.element.can.contains(act) && ($0.element.level != .card || card?.task != nil)
    }
    let best = able.max {
      ($0.element.level.rawValue, $0.offset) < ($1.element.level.rawValue, $1.offset)
    }?.element
    guard let best,
      !layers.contains(where: { $0.level.rawValue > best.level.rawValue && $0.blocks.contains(act) })
    else { return nil }
    return best
  }

  /// Whether the key was one of the app's.
  func press(_ chord: KeyChord) -> Bool {
    let calendar = layers.contains {
      $0.level == .page && ($0.can.contains(.calendarList) || $0.can.contains(.later))
    }
    let act = KeyMap.act(chord, taskOpen: card?.task != nil, calendar: calendar) {
      layer(for: $0) != nil
    }
    return act.map(run) ?? false
  }

  @discardableResult
  func run(_ act: KeyAct) -> Bool {
    guard let layer = layer(for: act) else { return false }
    guard layer.level != .card, let card, let open = card.task?.id else {
      press = Press(act: act, to: layer.id, below: nil)
      return true
    }
    // The page's: the card goes first, which keeps what's typed in it. One sheet has to be gone
    // before the next can come.
    card.task = nil
    Task {
      try? await Task.sleep(for: .milliseconds(600))
      if card.task == nil { press = Press(act: act, to: layer.id, below: open) }
    }
    return true
  }
}

extension View {
  /// What keys can do here while it's on screen. `run` is told which, and the task whose card was
  /// open when it's a page's. `blocks`: what isn't to be done now, by what lies below neither.
  func keys(
    _ can: Set<KeyAct>, _ level: KeyDesk.Level = .page, blocks: Set<KeyAct> = [],
    run: @escaping (KeyAct, String?) -> Void
  ) -> some View {
    modifier(KeyLayer(can: can, level: level, blocks: blocks, run: run))
  }

  // @feature:keys.title-fields
  /// Command+Return does this while the field is being typed in (`on`). `act` says whether there
  /// was something to do: else it's the sheet's.
  func savesByKey(_ on: Bool, _ act: @escaping () -> Bool) -> some View {
    modifier(KeySave(on: on, act: act))
  }

  /// Escape closes this sheet, which says nothing itself (else it's part of `.says`).
  func escapes() -> some View { modifier(KeyLevel(kind: .sheet)) }
}

private struct KeySave: ViewModifier {
  let on: Bool
  let act: () -> Bool
  @State private var id = UUID()
  @Environment(KeyDesk.self) private var desk: KeyDesk?

  func body(content: Content) -> some View {
    content
      .onChange(of: on, initial: true) { desk?.set(id, saves: on ? act : nil) }
      .onDisappear { desk?.set(id, saves: nil) }
  }
}

extension View {
  /// This board says where a new task right below one of its cards goes.
  // @feature:keys.new-task
  func addsBelow(_ task: @escaping (String) -> AddedFrom?) -> some View {
    modifier(BoardAdds(below: task))
  }
}

private struct BoardAdds: ViewModifier {
  let below: (String) -> AddedFrom?
  @State private var id = UUID()
  @Environment(KeyDesk.self) private var desk: KeyDesk?

  func body(content: Content) -> some View {
    content
      .onAppear { desk?.set(id, board: below) }
      .onDisappear { desk?.set(id, board: nil) }
  }
}

private struct KeyLayer: ViewModifier {
  let can: Set<KeyAct>
  let level: KeyDesk.Level
  let blocks: Set<KeyAct>
  let run: (KeyAct, String?) -> Void
  @State private var id = UUID()
  @Environment(KeyDesk.self) private var desk: KeyDesk?

  func body(content: Content) -> some View {
    content
      .onAppear { desk?.set(id, level, can, blocks: blocks) }
      .onDisappear { desk?.drop(id) }
      .onChange(of: [can, blocks]) { desk?.set(id, level, can, blocks: blocks) }
      .onChange(of: desk?.press) { _, press in
        if let press, press.to == id { run(press.act, press.below) }
      }
  }
}

/// The keys of the pages, or of one sheet.
struct KeyLevel: ViewModifier {
  enum Kind {
    case pages
    /// A sheet: Escape closes it, unless that would lose something.
    case sheet
    /// One that keeps what's typed as it closes: a task's card, a new task.
    case keeps
  }

  let kind: Kind
  /// Command+Return; nil: it closes a sheet that keeps what's typed.
  var save: (() -> Void)?
  @State private var front = Front()
  @State private var helping = false
  @Environment(Session.self) private var session
  @Environment(KeyDesk.self) private var desk: KeyDesk?
  @Environment(\.dismiss) private var dismiss

  /// Whether a letter does something here: on the pages and the card.
  private var letters: Bool { kind == .pages || kind == .keeps && save == nil }

  func body(content: Content) -> some View {
    content
      .background {
        KeyCatcher(front: front, close: close) { chord in
          guard letters else { return false }
          if chord == .typed("?") {
            helping = true
            return true
          }
          return desk?.press(chord) ?? false
        } typing: {
          desk?.typing($0)
        }
        .accessibilityHidden(true)
      }
      .environment(\.sheetForms, front.forms)
      .background { shortcuts.opacity(0).allowsHitTesting(false).accessibilityHidden(true) }
      // @feature:keys.shortcuts-dialog
      .sheet(isPresented: $helping) { KeysSheet().says().tint(Tone.primaryText) }
  }

  // @feature:keys.global
  @ViewBuilder private var shortcuts: some View {
    if letters {
      // @feature:keys.search-palette
      key("Search", "k") { desk?.run(.palette) }
      key("Settings", ",") { desk?.run(.settings) }
      if desk?.typing != true, let done = session.undoable, done.canUndo {
        key("Undo", "z") { session.undo(done) }
      }
    }
    // While a field is typed in; else the catcher hears it.
    Button("Close") { Front.escape(in: front.view?.window, "button") }.keyboardShortcut(.escape, modifiers: [])
    if kind == .keeps {
      // @feature:keys.title-fields
      key("Save", .return) {
        if desk?.save() == true { return }
        if let save { save() } else { dismiss() }
      }
    }
  }

  /// What Escape does here.
  private func close() {
    switch kind {
    case .pages: desk?.run(.close)
    case .sheet: if !front.forms.any, !front.stays { dismiss() }
    case .keeps: dismiss()
    }
  }

  /// Its name is what iPadOS says while Command is held.
  private func key(
    _ name: LocalizedStringKey, _ key: KeyEquivalent, _ with: EventModifiers = .command, _ act: @escaping () -> Void
  ) -> some View {
    // Under a sheet the page's are still there: it isn't meant.
    Button(name) {
      trial.notice("button \(String(describing: key.character), privacy: .public), front \(front.now)")
      if front.now { act() }
    }.keyboardShortcut(key, modifiers: with)
  }
}

/// Whether anything lies over a page or sheet.
final class Front {
  fileprivate weak var view: UIView?
  fileprivate var close: () -> Void = {}
  fileprivate static let all = NSHashTable<Front>.weakObjects()
  private static var escaped = ContinuousClock.now - .seconds(1)
  /// Its own: what's half typed below it isn't lost by closing it.
  let forms = SheetForms()

  /// The one whose Escape is meant in this window; nil: something lies on top that isn't one of
  /// them, like a menu.
  fileprivate static func first(in window: UIWindow?) -> Front? {
    guard let window else { return nil }
    return all.allObjects.first { $0.view?.window === window && $0.now }
  }

  /// Closes what's in front, whoever heard the key: iOS may still have the keyboard with the page
  /// below. Heard twice, by a button and the catcher, it's one press.
  static func escape(in window: UIWindow?, _ by: String) {
    trial.notice("escape by \(by, privacy: .public): \(all.allObjects.map { "\($0.now)" }.joined(separator: " "), privacy: .public)")
    guard escaped.duration(to: .now) > .milliseconds(200), let front = first(in: window) else { return }
    escaped = .now
    front.close()
  }

  var now: Bool {
    guard let view, let top else { return false }
    return top.viewIfLoaded.map(view.isDescendant) ?? false
  }

  /// A finger can't pull the sheet away now either (`interactiveDismissDisabled`).
  var stays: Bool { top?.isModalInPresentation ?? false }

  /// iOS shows sheets one over the other, each from the one below.
  private var top: UIViewController? {
    guard var top = view?.window?.rootViewController else { return nil }
    while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
    return top
  }
}

/// Hears the keys while nothing is typed in. Every sheet has one, also where no letter does
/// anything: iOS asks for a button's shortcut where the keyboard is, and else it would still be
/// with the page below.
private struct KeyCatcher: UIViewRepresentable {
  let front: Front
  let close: () -> Void
  let press: (KeyChord) -> Bool
  let typing: (Bool) -> Void

  func makeUIView(context: Context) -> Catcher {
    let view = Catcher(front: front)
    front.view = view
    Front.all.add(front)
    return view
  }

  func updateUIView(_ view: Catcher, context: Context) {
    (view.press, view.typing, front.close) = (press, typing, close)
  }

  /// `close` holds the front it's kept in.
  static func dismantleUIView(_ view: Catcher, coordinator: ()) { view.front.close = {} }

  final class Catcher: UIView {
    let front: Front
    var press: (KeyChord) -> Bool = { _ in false }
    var typing: (Bool) -> Void = { _ in }
    private var settling: Task<Void, Never>?
    /// A sheet went: what was below it hears the keys again.
    private static let gone = Notification.Name("com.ensydo.ios.keys-gone")

    init(front: Front) {
      self.front = front
      super.init(frame: .zero)
      _ = UIApplication.hears
      isUserInteractionEnabled = false
      let center = NotificationCenter.default
      for name in [
        UITextField.textDidBeginEditingNotification, UITextView.textDidBeginEditingNotification,
      ] {
        center.addObserver(self, selector: #selector(began), name: name, object: nil)
      }
      for name in [
        UITextField.textDidEndEditingNotification, UITextView.textDidEndEditingNotification,
      ] {
        center.addObserver(self, selector: #selector(ended), name: name, object: nil)
      }
      for name in [
        UIApplication.didBecomeActiveNotification, .GCKeyboardDidConnect,
        Self.gone,
      ] {
        center.addObserver(self, selector: #selector(changed), name: name, object: nil)
      }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { nil }

    override var canBecomeFirstResponder: Bool { true }

    override func didMoveToWindow() {
      super.didMoveToWindow()
      if window == nil { NotificationCenter.default.post(name: Self.gone, object: nil) }
      settle()
    }

    @objc private func began() { typing(true) }
    @objc private func ended() {
      typing(false)
      settle()
    }
    // A keyboard's come on a thread of its own.
    @objc nonisolated private func changed() { Task { @MainActor in settle() } }

    /// Takes the keyboard when nothing else wants it, a moment after what changed: the next field
    /// may be about to have it.
    func settle() {
      settling?.cancel()
      guard window != nil else { return }
      settling = Task { [weak self] in
        // Once more after a sheet has come all the way: before that iOS may refuse it.
        for wait in [150, 550] {
          try? await Task.sleep(for: .milliseconds(wait))
          guard !Task.isCancelled, let self, window != nil else { return }
          guard front.now, !isFirstResponder, Launch.keyboard || GCKeyboard.coalesced != nil
          else { continue }
          // A field, or what stands for one.
          if let now = UIResponder.first, now is UIKeyInput { continue }
          let took = becomeFirstResponder()
          trial.notice("catcher settles after \(wait): \(took)")
        }
      }
    }

    /// Escape as a command of its own: iOS may keep the key itself before it comes as a press.
    override var keyCommands: [UIKeyCommand]? {
      guard Front.first(in: window) != nil else { return nil }
      let escape = UIKeyCommand(input: UIKeyCommand.inputEscape, modifierFlags: [], action: #selector(escaped))
      escape.wantsPriorityOverSystemBehavior = true
      return [escape]
    }

    @objc private func escaped() { Front.escape(in: window, "command") }

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
      let mine = presses.filter { press in
        guard let key = press.key else { return false }
        if key.keyCode == .keyboardEscape {
          guard Front.first(in: window) != nil else { return false }
          Front.escape(in: window, "press")
          return true
        }
        return Self.chord(key).map(taken) ?? false
      }
      if mine.count < presses.count {
        super.pressesBegan(presses.subtracting(mine), with: event)
      }
    }

    private func taken(_ chord: KeyChord) -> Bool { front.now && press(chord) }

    /// Those with Command are the buttons'.
    private static func chord(_ key: UIKey) -> KeyChord? {
      let with = key.modifierFlags
      guard !with.contains(.command), !with.contains(.control) else { return nil }
      let plain = with.isDisjoint(with: [.shift, .alternate])
      switch key.keyCode {
      case .keyboardDeleteForward: return plain ? .delete : nil
      case .keyboardLeftArrow: return plain ? .left : nil
      case .keyboardRightArrow: return plain ? .right : nil
      case .keyboardUpArrow, .keyboardDownArrow: return nil
      default:
        return KeyChord(
          characters: key.characters, command: false, option: with.contains(.alternate),
          shift: with.contains(.shift))
      }
    }
  }
}

extension UIResponder {
  private static weak var found: UIResponder?

  /// Who has the keyboard.
  static var first: UIResponder? {
    found = nil
    UIApplication.shared.sendAction(#selector(tellFirst), to: nil, from: nil, for: nil)
    return found
  }

  @objc private func tellFirst() { UIResponder.found = self }

  private static var writing: (any UITextInput)? { first as? any UITextInput }

  /// Letters are being put together in the field.
  static var composing: Bool { writing?.markedTextRange != nil }

  /// Where the cursor is in the field, in UTF-16.
  static var cursor: Int? {
    guard let field = writing, let at = field.selectedTextRange else { return nil }
    return field.offset(from: field.beginningOfDocument, to: at.end)
  }
}
