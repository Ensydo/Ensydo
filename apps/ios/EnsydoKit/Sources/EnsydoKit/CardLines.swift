import Foundation
import Observation

/// What's typed on a task's card and not added yet, a checklist's line and a subtask: kept on this
/// device, sealed in the profile's own store, so that iOS ending the app, or the task being deleted
/// or moved meanwhile, doesn't lose it. Android's is `CardLines.kt`. A moved task has another id:
/// what's kept under one it had before is still its own.
// @feature:tasks.open-details
@MainActor
@Observable
public final class CardLines {
  public enum Field: String, CaseIterable, Sendable { case item, subtask }

  public var item = "" { didSet { typed(.item, oldValue != item) } }
  public var subtask = "" { didSet { typed(.subtask, oldValue != subtask) } }

  @ObservationIgnored private let task: String
  /// That of the profile it was opened in: signed out since, nothing goes to another's store.
  @ObservationIgnored private let driver: Driver?
  /// What the store has, as far as it's known.
  @ObservationIgnored private var kept: [Field: String] = [:]
  /// Typed in since the card opened: what the field holds counts, not what was kept.
  @ObservationIgnored private var touched: Set<Field> = []

  public init(_ task: String, _ hub: ScreenHub) {
    self.task = task
    driver = hub.driver
  }

  /// There's something in one of them.
  public var some: Bool { Field.allCases.contains { !Self.blank(self[$0]) } }

  public subscript(_ field: Field) -> String {
    get { field == .item ? item : subtask }
    set { if field == .item { item = newValue } else { subtask = newValue } }
  }

  /// Puts what was kept back in `field`, unless something was typed there already. `former`: the
  /// ids the task had, newest first.
  public func bring(_ field: Field, former: [String]) async {
    guard !touched.contains(field), let driver else { return }
    for (i, id) in ([task] + former).enumerated() {
      let there = await driver.kept(Self.key(field, id))
      if i == 0, kept[field] == nil { kept[field] = there ?? "" }
      guard let line = there else { continue }
      // Emptied under the id it has now, it's none; under an earlier one it says nothing.
      if Self.blank(line) { if i == 0 { return } else { continue } }
      guard !touched.contains(field) else { return }
      self[field] = line
      if i > 0 {
        // First here, then not there any more.
        keep()
        driver.keep(Self.key(field, id), "")
      }
      return
    }
  }

  /// Keeps what's typed as it is now.
  public func keep() {
    for field in touched {
      let line = Self.blank(self[field]) ? "" : self[field]
      guard line != kept[field] else { continue }
      driver?.keep(Self.key(field, task), line)
      kept[field] = line
    }
  }

  /// Empties `field` for the next one and gives what was in it to `add`, unless that's nothing.
  /// It's kept until that is written.
  public func take(_ field: Field, _ add: (String) -> Void) {
    let line = self[field]
    self[field] = ""
    if !Self.blank(line) { add(line) }
    Task {
      await driver?.written()
      keep()
    }
  }

  private func typed(_ field: Field, _ changed: Bool) { if changed { touched.insert(field) } }

  private static func blank(_ line: String) -> Bool { line.allSatisfy(\.isWhitespace) }
  private static func key(_ field: Field, _ task: String) -> String {
    "cardLine:\(field.rawValue):\(task)"
  }
}

extension Driver {
  /// A word of the shell's own in the store, sealed as all in it; nil: none was ever kept.
  func kept(_ key: String) async -> String? {
    let op: [String: JSON] = ["op": "getMeta", "key": .string(key)]
    return await withCheckedContinuation { done in
      storing.async { [self] in
        done.resume(returning: stored(op).flatMap { try? JSON(text: $0) }?["value"]?.string)
      }
    }
  }

  func keep(_ key: String, _ value: String) {
    let op: [String: JSON] = ["op": "setMeta", "key": .string(key), "value": .string(value)]
    storing.async { [self] in _ = stored(op) }
  }
}
