import EnsydoShares
import Foundation

/// Shares from other apps become tasks: what the share extension put aside (`SharedInbox`), made
/// into Inbox tasks by the core's `shared` event, with their pictures.
// @feature:capture.share-target
extension Session {
  /// Tells the share extension whether there's a store to share into, and deletes what's nobody's.
  func offerShares() {
    guard let shares else { return }
    switch phase {
    case .open:
      if let kept { try? shares.open(kept.store) }
    case .welcome: shares.close()
    // It may open again in a moment, or at the next start.
    case .opening, .failed: return
    }
    let stores = [kept?.store, aside?.profile.store].compactMap { $0 } + ended.map(\.store)
    shares.sweep(keeping: Set(stores), now: clock())
  }

  /// Makes tasks of what waits for the open store, in the order shared. Each goes from there once the
  /// core has its task and the app its pictures: stopped anywhere before, it's taken in again and
  /// ends as the same one task.
  public func takeShared() async {
    guard shares != nil, kept != nil, onScreen, phase == .open, !lettingGo, !sessionEnded else { return }
    // Shared while others are taken in, or before the Inbox is known: right after.
    guard !takingShared, browse.shown.model?.inbox != nil else {
      sharedDue = true
      return
    }
    takingShared = true
    defer { takingShared = false }
    repeat {
      sharedDue = false
      await takeWaiting()
    } while sharedDue && phase == .open
  }

  private func takeWaiting() async {
    guard let shares, let store = kept?.store else { return }
    let mine = opened
    var last: String?
    for item in shares.waiting(for: store) {
      let pictures = item.pictures
      guard !(item.title.isEmpty && item.text.isEmpty && item.url.isEmpty && pictures.isEmpty) else {
        // Only what isn't a picture, or is too large.
        shares.done(item)
        problem = "shared_unreadable"
        continue
      }
      // Beside files the core reads no link of its own; in the text it stays one.
      let text =
        pictures.isEmpty
        ? item.text : [item.text, item.url].filter { !$0.isEmpty }.joined(separator: "\n\n")
      let end = await run(
        [
          "feature": "add", "event": "shared", "now": .int(sharedAt(item)), "id": .string(item.id),
          "title": .string(item.title), "text": .string(text), "url": .string(item.url),
          "files": .array(pictures.map { .string($0.name) }),
        ], call: "add", fits: { $0["id"]?.string == item.id })
      // It waits there for the next time.
      guard mine == opened, case .done(_, nil) = end else { break }
      let task = item.id
      var taken: [Picked] = []
      for picture in pictures {
        guard let there = picture.there else { continue }
        guard let file = files.take(
          over: there.file, as: "\(item.id)-\(picture.index)", name: picture.name, type: there.type,
          for: .init(task: task, comment: false))
        else { break }
        taken.append(file)
      }
      let whole = taken.count == pictures.filter { $0.there != nil }.count
      if whole { shares.done(item) }
      files.attach(taken, to: task)
      // What couldn't be moved waits there for the next time.
      guard whole else {
        problem = "shared_file"
        break
      }
      last = task
    }
    // Over a form with text in it, it would take that away.
    if let last, unsavedForms.isEmpty { sharedIn = last }
  }

  #if canImport(Darwin)
    /// For the app's `init`: what it has in common with its share extension.
    public nonisolated static var group: URL? { SharedInbox.container }
    /// Posted when something was shared while the app is on screen, once `listenForShares` was called.
    public nonisolated static let shareArrived = SharedInbox.arrived
    public nonisolated static func listenForShares() { SharedInbox.listen() }
  #endif

  /// When it was shared; a clock set back or a broken note doesn't date a task.
  private func sharedAt(_ item: SharedItem) -> Int64 {
    let now = Int64(clock().timeIntervalSince1970 * 1000)
    return (now - 90 * 86_400_000...now).contains(item.at) ? item.at : now
  }
}
