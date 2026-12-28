/// What keeps changes from the server while everything else syncs, or this version from syncing at
/// all: the server's code for it (Android's core/SyncLimit.kt). The changes stay on the device.
// @feature:sync.limits
// @feature:sync.update-required
public enum SyncLimit: String, Sendable, CaseIterable {
  case storage = "storage_full"
  /// Only a shared list's owner is at the limit.
  case sharedStorage = "shared_storage_full"
  case lists = "too_many_lists"
  case writes = "too_many_writes"
  /// The server refused single changes.
  case refused = "changes_refused"
  case update

  /// What stands after a sync's status: a refusal names it, a sync that got through clears it (what
  /// that one left out is told right after), and anything between keeps the last one.
  static func next(_ shown: SyncLimit?, status: String, code: String?) -> SyncLimit? {
    switch status {
    case "idle": nil
    case "error": code.flatMap(SyncLimit.init) ?? shown
    default: shown
    }
  }
}
