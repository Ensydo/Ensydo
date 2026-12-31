import EnsydoGlance
import Foundation

/// Keeps what the widgets show (`GlanceBook`) in step with the open profile. The Keychain is
/// asked off the main thread, one thing after the other.
// @feature:capture.today-widget
@MainActor
final class Glancing {
  private let book: GlanceBook
  private var last: Task<Void, Never>?
  /// A widget has something else to show.
  var changed: (() -> Void)?

  init(_ keys: any KeyStore) { book = GlanceBook(keys) }

  /// `still`: it's the open one, asked when its turn comes.
  func open(_ store: String, still: @escaping @MainActor () -> Bool) {
    change(if: still) {
      try $0.open(store)
      return true
    }
  }
  func show(_ glance: Glance, of store: String) { change { try $0.keep(glance, of: store) } }
  /// Nil: the list of that place is gone.
  func show(_ list: GlanceList?, at place: GlancePlace, of store: String) {
    change { try $0.keep(list, at: place, of: store) }
  }
  /// The lists to choose from: nothing on the home screen says them.
  func offer(_ places: GlancePlaces, of store: String) {
    change {
      try $0.keep(places, of: store)
      return false
    }
  }
  /// Only these places are on the home screen.
  func only(_ places: Set<GlancePlace>, of store: String) {
    change {
      try $0.only(places, of: store)
      return false
    }
  }
  func placed(of store: String) async -> Set<GlancePlace> {
    await next(false) { try $0.placed(of: store) } ?? []
  }
  func forget(_ store: String) { delete(store) }
  func clear() { delete(nil) }

  /// Titles that stayed would show on after a log-out: tried again if the Keychain didn't let go,
  /// and at the next start.
  private func delete(_ store: String?) {
    change { book in
      do { try book.forget(store) } catch {
        Thread.sleep(forTimeInterval: 0.2)
        try book.forget(store)
      }
      return true
    }
  }

  /// What was asked so far is with the Keychain.
  func done() async { await last?.value }

  func tick(_ tick: Glance.Tick, of store: String) async -> Bool {
    await next { try $0.tick(tick, of: store) } ?? false
  }
  func ticks(of store: String) async -> [Glance.Tick] {
    await next(false) { try $0.ticks(of: store) } ?? []
  }
  func settle(_ tick: Glance.Tick, of store: String) async {
    _ = await next { try $0.settle(tick, of: store) }
  }

  private func change(
    if still: @escaping @MainActor () -> Bool = { true },
    _ does: @escaping @Sendable (GlanceBook) throws -> Bool
  ) {
    _ = then(if: still, does) { $0 == true }
  }

  private func next<T: Sendable>(
    _ tells: Bool = true, _ does: @escaping @Sendable (GlanceBook) throws -> T
  ) async -> T? {
    await then(does) { $0 != nil && tells }.value
  }

  private func then<T: Sendable>(
    if still: @escaping @MainActor () -> Bool = { true },
    _ does: @escaping @Sendable (GlanceBook) throws -> T, tells: @escaping @MainActor (T?) -> Bool
  ) -> Task<T?, Never> {
    let (before, book) = (last, book)
    let task = Task {
      await before?.value
      guard still() else { return T?.none }
      let result = await Task.detached { try? does(book) }.value
      if tells(result) { changed?() }
      return result
    }
    last = Task { _ = await task.value }
    return task
  }
}

extension Session {
  /// Told when a widget has something else to show.
  public var onGlance: (() -> Void)? {
    get { glancing?.changed }
    set { glancing?.changed = newValue }
  }

  /// A box in a widget, which may be what started the app: kept first, so that the row is
  /// gone whatever happens to the app, then written as a reminder's Done is. `store`: whose row it
  /// was.
  // @feature:capture.today-widget
  public func tickOff(_ tick: Glance.Tick, of store: String) async {
    guard await glancing?.tick(tick, of: store) == true else { return }
    await start()
    await writeTicks()
    // The app is stopped again right after this.
    await settled()
  }

  /// The places the list widgets on the home screen are of, as iOS tells the app. Until then it's
  /// those they were of last.
  // @feature:capture.list-widget
  public func glance(at places: Set<GlancePlace>) { placed?.show(places) }

  /// A widget just put on `place`, which the app knows nothing of yet: works out what it shows.
  // @feature:capture.list-widget
  public func fill(_ place: GlancePlace, of store: String) async {
    await start()
    guard phase == .open, kept?.store == store, let glancing, let placed else { return }
    placed.add(place)
    // iOS stops the app again right after this.
    await briefly(.seconds(10)) {
      await placed.written()
      await glancing.done()
    }
  }

  /// Whether a widget of `store`'s may open or add to `place`: that store is the open one. A list
  /// that's gone by then has no page.
  public func shows(_ place: GlancePlace, of store: String) -> Bool {
    phase == .open && kept?.store == store
  }

  /// Whether the widget may open the task `id` it showed for `store`: that store is the open one, and
  /// has the task, not in the trash.
  public func shows(_ id: String, of store: String) async -> Bool {
    guard phase == .open, kept?.store == store, Self.isId(id) else { return false }
    let model = ScreenModel<TaskCard>(.task(id), hub)
    let running = Task { await model.run() }
    defer { running.cancel() }
    let end = ContinuousClock.now + .seconds(5)
    while case .loading = model.shown, .now < end, !Task.isCancelled {
      try? await Task.sleep(for: .milliseconds(10))
    }
    guard case .model(let card) = model.shown else { return false }
    return card.trashed != true && phase == .open && kept?.store == store
  }

  /// Whether `id` looks like one the core gives (`ensydo-kernel` `ids.rs`): a UUID in small letters.
  static func isId(_ id: String) -> Bool {
    UUID(uuidString: id)?.uuidString.lowercased() == id
  }

  /// Hands the core what was ticked off in the widget. What finds no open profile waits for one.
  /// Writing one twice does nothing: its row goes with its tick, and a repeating task that moved on
  /// isn't moved again; so nothing happens twice if the app is stopped between the two.
  /// `opening`: the profile is, and nobody can do anything in the app yet.
  func writeTicks(opening: Bool = false) async {
    guard let glancing else { return }
    let before = ticking
    let mine = Task {
      await before?.value
      let open = opened
      guard phase == .open || opening, let store = kept?.store else { return }
      for tick in await glancing.ticks(of: store) {
        // Not written (the store can't be opened, or this closed meanwhile): it waits for the next.
        guard await tickedOff(tick.id, occ: tick.occ), opened == open, kept?.store == store
        else { continue }
        await glancing.settle(tick, of: store)
      }
    }
    ticking = mine
    await mine.value
  }
}
