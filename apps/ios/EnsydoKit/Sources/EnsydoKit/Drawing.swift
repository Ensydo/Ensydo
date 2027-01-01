import Foundation
import Observation

/// A drawing in the editor: the web's own page (apps/web/src/lib/drawing/android), which has the
/// scene and nothing else. This has the file: it hands the page what's in it, keeps what's drawn as
/// it goes, so an app that's ended loses none of it, and gives it its place once it's closed.
/// They talk in JSON over one port (bridge.ts there); what the page says is checked here, since
/// it shows what others drew.
// @feature:attachments.drawing
@MainActor @Observable public final class Drawing: Identifiable {
  public enum Stage: Hashable, Sendable { case loading, open, failed }

  public nonisolated static let type = "application/vnd.excalidraw+json"
  private nonisolated static let ending = ".excalidraw"
  /// The largest file and message read here.
  private nonisolated static let most = 48 << 20

  public nonisolated let id = UUID()
  /// Without its ending.
  public let name: String
  public let readOnly: Bool
  public private(set) var stage = Stage.loading
  /// What's open is on the screen too. iOS can leave a page without a frame for a while: until then it
  /// shows what it showed while it loaded, so the app's cover stays.
  public private(set) var seen = false
  /// Something was drawn: closing saves it.
  public private(set) var changed = false
  /// Which page shows it: one that iOS ended gets a successor, for which the view makes a new one.
  public private(set) var page = 0
  /// While it's being closed.
  public private(set) var closing = false
  /// Goes up when the page asks to be closed (Escape on a keyboard).
  public private(set) var leaving = 0
  /// The file as it was when it was opened, to be shared. Nil for a new one.
  public private(set) var opened: OpenedFile?

  /// How long the page may take to show it, and to say what's drawn.
  @ObservationIgnored var patience: (load: Duration, answer: Duration) = (.seconds(30), .seconds(5))

  @ObservationIgnored private let files: Files
  @ObservationIgnored private let purpose: Files.Purpose
  /// Gives what was drawn its place, and the attachment that had it; nil: nothing is drawn on it.
  @ObservationIgnored private let place: (@MainActor (Picked, _ old: Attachment?) -> Void)?
  /// The attachment it is; nil for a new one.
  @ObservationIgnored private var file: Attachment?
  /// What's drawn, as it's kept.
  @ObservationIgnored private var kept: Picked?
  /// It was saved before, and only didn't get to its place.
  @ObservationIgnored private var takenOver = false
  @ObservationIgnored private var blank = false
  @ObservationIgnored private var scene: Data?
  @ObservationIgnored private var loaded = false
  @ObservationIgnored private var ready = false
  @ObservationIgnored private var given = false
  @ObservationIgnored private var started = false
  @ObservationIgnored private var ended = false
  @ObservationIgnored private var dark = false
  @ObservationIgnored private var german = false
  @ObservationIgnored private var say: (@MainActor (String) -> Void)?
  @ObservationIgnored private var look: (@MainActor () -> Void)?
  @ObservationIgnored private var last: Task<Void, Never>?
  @ObservationIgnored private var asks: [Int: CheckedContinuation<Bool, Never>] = [:]
  @ObservationIgnored private var asked = 0

  /// A new one, named with `free`. `place` as in the other.
  public init(
    new name: String, for purpose: Files.Purpose, _ files: Files,
    place: @escaping @MainActor (Picked, Attachment?) -> Void
  ) {
    (self.name, self.purpose, self.files, self.place) = (name, purpose, files, place)
    readOnly = false
  }

  /// One of a task or comment. Without `place` it's only looked at.
  public init(
    _ file: Attachment, of item: String, _ files: Files,
    place: (@MainActor (Picked, _ old: Attachment?) -> Void)?
  ) {
    name = Self.bare(file.name)
    purpose = .init(task: item, comment: false)
    (self.file, self.files, self.place) = (file, files, place)
    readOnly = place == nil
  }

  /// "Drawing", and "Drawing 2" where there is one: `names` are the files' beside it.
  public static func free(_ word: String, beside names: [String]) -> String {
    let taken = Set(names.map { bare($0).lowercased() })
    guard taken.contains(word.lowercased()) else { return word }
    var n = 2
    while taken.contains("\(word) \(n)".lowercased()) { n += 1 }
    return "\(word) \(n)"
  }

  private nonisolated static func bare(_ name: String) -> String {
    name.lowercased().hasSuffix(ending) ? String(name.dropLast(ending.count)) : name
  }

  // MARK: The page

  public func start(dark: Bool, german: Bool) {
    guard !started else { return }
    started = true
    (self.dark, self.german) = (dark, german)
    next { await $0.load() }
  }

  public func look(dark: Bool) {
    guard dark != self.dark else { return }
    self.dark = dark
    if given { tell(["t": "theme", "theme": theme]) }
  }

  private var theme: JSON { dark ? "dark" : "light" }

  /// How page `page` is told something. With `look` it's to say "seen" once what it shows now is on the
  /// screen, however long that takes.
  public func connect(
    _ page: Int, look: @escaping @MainActor () -> Void,
    _ say: @escaping @MainActor (String) -> Void
  ) {
    if page == self.page { (self.look, self.say) = (look, say) }
  }

  /// What page `page` says.
  public func heard(_ text: String, from page: Int) {
    next {
      guard page == $0.page else { return }
      await $0.take(Self.read(text))
    }
  }

  /// iOS ended the page's process: another takes over with what's kept.
  public func lost(_ page: Int) {
    next {
      guard page == $0.page, !$0.ended, $0.stage != .failed else { return }
      ($0.say, $0.look, $0.ready, $0.given, $0.loaded) = (nil, nil, false, false, false)
      $0.seen = false
      $0.answerAll()
      // One it can't show at all would end them all.
      guard page < 2 else { return $0.fail() }
      $0.stage = .loading
      $0.page += 1
      await $0.load()
    }
  }

  /// It couldn't be shown: no page, or its files are missing.
  public func fail(_ page: Int) { next { if page == $0.page { $0.fail() } } }

  private func fail() {
    stage = .failed
    answerAll()
  }

  private func load() async {
    if let file, kept == nil, opened == nil {
      // One that's on its way there is the newer one, and one that failed is gone on with.
      let (now, left) = await files.settled(file) { [weak self] in self?.ended != false }
      self.file = now
      // Closed meanwhile, or not to be drawn on: it's a failed upload again, to be tried from the card.
      if let left, ended || readOnly { files.offer(left, for: purpose, replaces: now.id) }
      if ended { return }
      if !readOnly, let left {
        (kept, takenOver) = (left, true)
      } else {
        let opened = await files.open(now, of: purpose.task)
        if ended {
          // Closed meanwhile: nobody else would delete the readable copy.
          if let opened { files.close(opened) }
          return
        }
        guard let opened else { return fail() }
        self.opened = opened
      }
    }
    if let from = kept.map(files.place) ?? opened?.url {
      guard let data = await Self.content(from) else { return fail() }
      scene = data
    }
    loaded = true
    wait()
    await give()
  }

  /// Gives a page up that doesn't come, or doesn't open what it was given.
  private func wait() {
    let (page, given) = (page, given)
    Task {
      try? await Task.sleep(for: patience.load)
      if page == self.page, given == self.given, stage == .loading { fail() }
    }
  }

  private func give() async {
    guard loaded, ready, !given, stage == .loading, !ended else { return }
    given = true
    wait()
    let text = await Self.opening(scene, theme: theme, german: german, readOnly: readOnly)
    scene = nil
    say?(text)
  }

  private func tell(_ message: JSON) { say?(message.text) }

  private nonisolated static func opening(
    _ scene: Data?, theme: JSON, german: Bool, readOnly: Bool
  ) async -> String {
    let message: JSON = [
      "t": "open", "json": JSON(scene.map { String(decoding: $0, as: UTF8.self) }), "theme": theme,
      "lang": german ? "de" : "en", "readOnly": .bool(readOnly),
    ]
    return message.text
  }

  private nonisolated static func content(_ url: URL) async -> Data? {
    let size = try? FileManager.default.attributesOfItem(atPath: url.path)[.size] as? NSNumber
    guard let size, size.intValue <= most, let data = try? Data(contentsOf: url), Shape(data) != nil
    else { return nil }
    return data
  }

  /// All that's read of a drawing here: that it is one, and whether anything is on it.
  private struct Shape: Decodable {
    struct Element: Decodable { let isDeleted: Bool? }
    let type: String
    let elements: [Element]
    init?(_ data: Data) {
      guard let read = try? JSONDecoder().decode(Shape.self, from: data), read.type == "excalidraw"
      else { return nil }
      self = read
    }
    var blank: Bool { elements.allSatisfy { $0.isDeleted == true } }
  }

  private struct Told: Decodable {
    let t: String
    let id: Int?
    let json: String?
  }

  private enum Said: Sendable {
    case ready, opened, seen, failed, changed, close
    case draft(Data, blank: Bool)
    /// Nil: nothing changed.
    case scene(Int, (Data, blank: Bool)?)
    /// The answer to an ask, not to be used.
    case nonsense(Int?)
  }

  private nonisolated static func read(_ text: String) async -> Said {
    // Its text is in there escaped, so it's at most twice as long and more.
    guard text.utf8.count <= 2 * most,
      let told = try? JSONDecoder().decode(Told.self, from: Data(text.utf8))
    else { return .nonsense(nil) }
    let drawn = told.json.flatMap { json -> (Data, blank: Bool)? in
      let data = Data(json.utf8)
      return data.count <= most ? Shape(data).map { (data, $0.blank) } : nil
    }
    switch told.t {
    case "ready": return .ready
    case "opened": return .opened
    case "seen": return .seen
    case "failed": return .failed
    case "changed": return .changed
    case "close": return .close
    case "draft": return drawn.map { .draft($0.0, blank: $0.blank) } ?? .nonsense(nil)
    case "scene":
      guard let id = told.id, told.json == nil || drawn != nil else { return .nonsense(told.id) }
      return .scene(id, drawn)
    default: return .nonsense(nil)
    }
  }

  private func take(_ said: Said) async {
    guard !ended else { return }
    switch said {
    case .ready:
      ready = true
      await give()
    case .opened:
      guard given, stage == .loading else { return }
      stage = .open
      look?()
    case .seen:
      guard stage == .open, !seen else { return }
      seen = true
      // So closing saves it.
      if takenOver { changed = true }
    case .failed: fail()
    case .changed: if !readOnly { changed = true }
    case .close: leaving += 1
    case .draft(let data, let blank): _ = await keep(data, blank)
    case .scene(let id, let drawn):
      var held = true
      if let drawn { held = await keep(drawn.0, drawn.blank) }
      asks.removeValue(forKey: id)?.resume(returning: held)
    case .nonsense(let id): if let id { asks.removeValue(forKey: id)?.resume(returning: false) }
    }
  }

  private func keep(_ data: Data, _ blank: Bool) async -> Bool {
    guard !readOnly else { return false }
    changed = true
    let file = await files.keep(
      drawing: data, in: kept, name: name + Self.ending, for: purpose,
      replaces: file?.id)
    guard let file else { return false }
    (kept, self.blank) = (file, blank)
    return true
  }

  // MARK: Closing

  /// Asks the page for what's drawn; false when it couldn't be kept.
  private func ask() async -> Bool {
    asked += 1
    let id = asked
    return await withCheckedContinuation { waiter in
      asks[id] = waiter
      tell(["t": "ask", "id": .int(Int64(id))])
      Task {
        try? await Task.sleep(for: patience.answer)
        asks.removeValue(forKey: id)?.resume(returning: false)
      }
    }
  }

  private func answerAll() {
    let left = asks.values
    asks = [:]
    for waiter in left { waiter.resume(returning: false) }
  }

  /// Saves what's drawn and gives it its place. False when that failed: it's still open.
  public func close() async -> Bool {
    guard !closing, !ended else { return ended }
    closing = true
    defer { closing = false }
    if stage == .open, !readOnly, await !ask() { return ended }
    // Gone meanwhile: that kept it its own way.
    guard !ended else { return true }
    end()
    // Drawn before and never shown this time: not saved unseen, it stays offered.
    if takenOver, !changed {
      if let kept { files.offer(kept, for: purpose, replaces: file?.id) }
      return true
    }
    // A new one with nothing on it isn't one.
    if let kept {
      if file == nil, blank { files.letGo([kept]) } else { place?(kept, file) }
    }
    return true
  }

  /// Closes it without what was drawn.
  public func discard() {
    guard !ended else { return }
    if takenOver { return left() }
    end()
    if let kept { files.letGo([kept]) }
  }

  /// Its view went without either, locked or with its card: what's kept is offered where it belongs.
  public func left() {
    next {
      guard !$0.ended else { return }
      $0.end()
      guard let kept = $0.kept else { return }
      if $0.file == nil, $0.blank { return $0.files.letGo([kept]) }
      if $0.purpose == .newTask {
        $0.place?(kept, $0.file)
      } else {
        $0.files.offer(kept, for: $0.purpose, replaces: $0.file?.id)
      }
    }
  }

  private func end() {
    ended = true
    (say, look) = (nil, nil)
    answerAll()
    if let opened { files.close(opened) }
    opened = nil
  }

  /// One thing after the other, as it was said.
  private func next(_ step: @escaping @MainActor (Drawing) async -> Void) {
    let before = last
    last = Task {
      await before?.value
      await step(self)
    }
  }
}

extension Attachment {
  public var isDrawing: Bool { kind == .drawing }
}
