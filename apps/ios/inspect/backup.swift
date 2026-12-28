// The app's folders with readable files, `open` and `taken`, are left out of the phone's backups:
// their mark, read back from the simulator's disk. Linux, where the kit's tests run, has none.
//
//   swift apps/ios/inspect/backup.swift <the app's data folder>
import Foundation

let root = URL(fileURLWithPath: CommandLine.arguments[1])
  .appendingPathComponent("Library/Application Support/ensydo")
let all = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil)
let folders = (all?.allObjects as? [URL] ?? [])
  .filter { ["open", "taken"].contains($0.lastPathComponent) && $0.hasDirectoryPath }
let backedUp = try folders.filter {
  try $0.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup != true
}
print("\(folders.count) folders with readable files, \(backedUp.count) of them in backups")
exit(Set(folders.map(\.lastPathComponent)).count == 2 && backedUp.isEmpty ? 0 : 1)
