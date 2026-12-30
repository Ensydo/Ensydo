import Foundation
import Observation

/// What was opened and searched for last on this device, for Search to offer again: also after the
/// app was ended, not synced. In the Keychain as a whole, for a search's words are what the tasks
/// say. One store's at a time: another profile's takes its place.
@MainActor
@Observable
public final class Recents {
  /// A search as it was typed: its filters, then the words after them.
  public struct Search: Codable, Hashable, Sendable {
    public let filters: [SearchResults.Filter]
    public let words: String

    /// Nil: nothing was asked for. Without the lists' icons, which may be others by then.
    public init?(_ filters: [SearchResults.Filter], _ words: String) {
      let words = words.trimmingCharacters(in: .whitespaces)
      if filters.isEmpty, words.isEmpty { return nil }
      self.filters = filters.map(\.unmarked)
      self.words = words
    }
  }

  private struct Kept: Codable, Equatable, Sendable {
    let store: String
    var tasks: [String] = []
    /// By `LastView`'s words: ids, never a tag.
    var places: [String] = []
    var searches: [Search] = []

    /// With what `older` has besides, after its own.
    func over(_ older: Kept) -> Kept {
      var all = self
      all.tasks = Self.first(tasks + older.tasks, 20)
      all.places = Self.first(places + older.places, 8)
      all.searches = Self.first(searches + older.searches, 5)
      return all
    }

    private static func first<One: Hashable>(_ all: [One], _ most: Int) -> [One] {
      var seen: Set<One> = []
      return Array(all.filter { seen.insert($0).inserted }.prefix(most))
    }
  }

  nonisolated static let name = "recents"
  private var kept: Kept?
  /// What an earlier run left isn't read yet, or can't be: nothing is written over it.
  @ObservationIgnored private var unread = true
  @ObservationIgnored private let keys: any KeyStore
  /// The Keychain is asked off the main thread, one thing after the other.
  @ObservationIgnored private var last: Task<Void, Never>?

  init(_ keys: any KeyStore) { self.keys = keys }

  /// The tasks opened last, newest first.
  public var tasks: [String] { kept?.tasks ?? [] }
  /// The places opened last, newest first.
  public var places: [LastView] { (kept?.places ?? []).compactMap { LastView($0) } }
  /// The last searches that led somewhere, newest first.
  public var searches: [Search] { kept?.searches ?? [] }

  public func opened(task id: String) { add { $0.tasks = [id] } }
  public func opened(_ place: LastView) { add { $0.places = [place.word] } }
  /// Something found by it was opened, or it was asked for with Return.
  public func searched(_ search: Search?) {
    if let search { add { $0.searches = [search] } }
  }

  private func add(_ one: (inout Kept) -> Void) {
    guard let kept else { return }
    var new = Kept(store: kept.store)
    one(&new)
    self.kept = new.over(kept)
    if !unread { write() }
  }

  /// `store` is the open one now. What's opened before the last run's is read comes before it.
  func open(_ store: String) {
    kept = Kept(store: store)
    unread = true
    next { [weak self] keys in
      let data: Data?
      do { data = try keys.read(Self.name) } catch { return }
      let left = data.flatMap { try? JSONDecoder().decode(Kept.self, from: $0) }
      await self?.read(left, for: store)
    }
  }

  private func read(_ left: Kept?, for store: String) {
    guard let mine = kept, mine.store == store else { return }
    unread = false
    let all = left.flatMap { $0.store == store ? mine.over($0) : nil } ?? mine
    kept = all
    if all != left { write() }
  }

  private func write() {
    guard let kept, let data = try? JSONEncoder().encode(kept) else { return }
    next { try? $0.write(Self.name, data) }
  }

  /// `store` is gone from this device, and what was opened and searched for in it with it.
  func forget(_ store: String) {
    if kept?.store == store { kept = nil }
    next { keys in
      let data = try? keys.read(Self.name)
      let left = data.flatMap { try? JSONDecoder().decode(Kept.self, from: $0) }
      if left == nil || left?.store == store { try? keys.delete(Self.name) }
    }
  }

  /// No profile is open: what's left of one that isn't in `there` goes. iOS keeps the Keychain of an
  /// app that was deleted, and one stopped in a log-out may not have come to it.
  func tidy(but there: Set<String>) {
    next { keys in
      guard let data = try? keys.read(Self.name) else { return }
      let left = try? JSONDecoder().decode(Kept.self, from: data)
      if left.map({ there.contains($0.store) }) != true { try? keys.delete(Self.name) }
    }
  }

  private func next(_ does: @escaping @Sendable (any KeyStore) async -> Void) {
    let before = last
    last = Task.detached { [keys] in
      await before?.value
      await does(keys)
    }
  }
}
