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

  /// What stands after a sync's status: a refusal names it, anything else keeps the last one until
  /// a sync got through and left nothing out (`Session.noted`).
  static func next(_ shown: SyncLimit?, status: String, code: String?) -> SyncLimit? {
    status == "error" ? code.flatMap(SyncLimit.init) ?? shown : shown
  }
}
