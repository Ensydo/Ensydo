import XCTest

/// Backups into a folder of the phone's own Files, and the way back from one of them: through
/// iOS's real picker, bookmarks and Keychain, which the kit's tests on Linux can't have.
nonisolated extension TourTests {
  // @feature:backup.auto-folder
  // @feature:backup.local-setup
  // @feature:backup.restore
  // @feature:settings.local-delete
  /// Without an account: a folder chosen once is still the app's after a restart; of four backups
  /// the last two stay, and a file that isn't ours. Then all is deleted from the phone, and the
  /// task comes back from the folder with the recovery key.
  @MainActor func testBackupFolderAndRestore() throws {
    let name = "Ensydo backups"
    let folder = try onMyIPhone().appendingPathComponent(name)
    let files = FileManager.default
    try? files.removeItem(at: folder)
    try files.createDirectory(at: folder, withIntermediateDirectories: true)
    let foreign = folder.appendingPathComponent("ensydo-backup-2020-01-01-0000.zip")
    try Data("another phone's".utf8).write(to: foreign)
    func ours() -> Set<String> {
      let all = (try? files.contentsOfDirectory(atPath: folder.path)) ?? []
      return Set(all.filter { $0.hasSuffix(".zip") && $0 != foreign.lastPathComponent })
    }
    /// Waits for a backup that wasn't there before, and for the older ones to be gone.
    func written(_ before: Set<String>, leaving count: Int) -> Set<String> {
      for _ in 0..<60 {
        let now = ours()
        if now.count == count, !now.isSubset(of: before) { return now }
        Thread.sleep(forTimeInterval: 0.5)
      }
      XCTFail("not \(count) with a new one: \(ours().sorted()), before: \(before.sorted())")
      return ours()
    }

    var app = XCUIApplication()
    app.launchArguments = ["-guide", "NO"]
    app.launch()
    func see(_ e: XCUIElement, _ what: String) { seePastQuestions(e, what, in: app) }
    func tap(_ id: String) {
      let button = app.buttons[id].firstMatch
      _ = button.waitForExistence(timeout: 15)
      for _ in 0..<6 where !(button.exists && button.isHittable) { app.swipeUp() }
      see(button, id)
      // Off while a backup is under way: a tap then does nothing.
      for _ in 0..<60 where !button.isEnabled { Thread.sleep(forTimeInterval: 0.5) }
      button.tap()
    }
    func settings() {
      app.terminate()
      app = XCUIApplication()
      app.launchArguments = ["-guide", "NO", "-settings", "data"]
      app.launch()
    }
    /// Deletes what's on the phone, from Settings › Backup & export.
    func deleteEverything() {
      tap("delete everything")
      let sure = app.alerts.buttons["Delete everything"]
      see(sure, "whether to delete everything")
      sure.tap()
      see(app.buttons["get started"], "the start screen")
    }
    // Another test's local profile may be here, with a key of its own.
    if !app.buttons["get started"].waitForExistence(timeout: 10) {
      settings()
      deleteEverything()
    }
    tap("get started")
    let title = "Kept in a folder \(Int.random(in: 1000...9999))"
    tap("add")
    let task = app.field("new task")
    see(task, "quick add")
    task.enter(title)
    task.typeText("\n")
    see(app.buttons["check \(title)"], "the new task")

    // Its recovery key first, then the folder.
    settings()
    tap("backup folder")
    let shown = app.any("key")
    see(shown, "the recovery key")
    let key = try XCTUnwrap(shown.stringValue)
    tap("key saved")
    let typed = app.field("recovery key")
    see(typed, "the field for the key")
    typed.tap()
    typed.typeText(key)
    tap("key done")
    pick([name, "On My iPhone"], in: app)
    let open = app.buttons["Open"].firstMatch
    see(open, "Files' Open")
    open.tap()
    // The first comes at once.
    let first = written([], leaving: 1)
    // The file is there a moment before the app has noted it: until then its button is off.
    let now = app.buttons["backup now"].firstMatch
    see(now, "Back up now")
    for _ in 0..<60 where !now.isEnabled { Thread.sleep(forTimeInterval: 0.5) }

    // After a restart the folder is still open to the app.
    settings()
    tap("backup now")
    let second = written(first, leaving: 2)
    XCTAssert(first.isSubset(of: second), "the one before is gone")
    tap("backup now")
    let third = written(second, leaving: 2)
    XCTAssert(first.isDisjoint(with: third), "the oldest is still there")
    tap("backup now")
    let last = written(third, leaving: 2)
    XCTAssertEqual(
      try Data(contentsOf: foreign), Data("another phone's".utf8), "another phone's file was touched")
    let picture = XCTAttachment(screenshot: app.screenshot())
    picture.lifetime = .keepAlways
    add(picture)

    // The phone's data is gone; what's in the folder isn't.
    deleteEverything()
    XCTAssertEqual(ours(), last, "the backups went with the data")
    app.terminate()
    app = XCUIApplication()
    app.launchArguments = ["-guide", "NO"]
    app.launch()
    tap("restore")
    tap("choose backup")
    let newest = try XCTUnwrap(last.subtracting(third).first)
    pick([(newest as NSString).deletingPathExtension, name, "On My iPhone"], in: app)
    let again = app.field("recovery key")
    see(again, "the field for the key")
    again.tap()
    again.typeText(key)
    tap("restore run")
    see(app.buttons["check \(title)"], "the task from the backup")
  }

  /// Taps the first of `way` in Files' picker, by way of the later ones: it opens where it was left.
  @MainActor private func pick(_ way: [String], in app: XCUIApplication) {
    // Its own bar: the app behind it has a Browse too.
    let browse = app.tabBars["DOC.browsingModeTabBar"].buttons["Browse"]
    seePastQuestions(browse, "Files' picker", in: app)
    browse.tap()
    for _ in 0..<40 {
      for (i, name) in way.enumerated() {
        // Not a second backup of the same minute, which has -2 after the same name.
        let called = NSPredicate(
          format: "(label BEGINSWITH %@ OR identifier BEGINSWITH %@) AND NOT label BEGINSWITH %@",
          name, name, name + "-")
        // Already in it, and its files still load: its name on top opens a menu.
        if i > 0, app.navigationBars.buttons.matching(called).firstMatch.exists { break }
        let cell = app.cells.matching(called).firstMatch
        let button = app.buttons.matching(called).firstMatch
        guard let there = [cell, button].first(where: { $0.exists && $0.isHittable }) else { continue }
        there.tap()
        if i == 0 { return }
        break
      }
      Thread.sleep(forTimeInterval: 1)
    }
    // Its screen, as Files' names for things change with iOS.
    print(app.debugDescription)
    XCTFail("not in Files: \(way[0])")
  }

  /// Where Files' "On My iPhone" lies on the Mac that runs the simulator.
  @MainActor private func onMyIPhone() throws -> URL {
    let data = try XCTUnwrap(
      ProcessInfo.processInfo.environment["SIMULATOR_SHARED_RESOURCES_DIRECTORY"], "no simulator")
    let groups = URL(fileURLWithPath: data).appendingPathComponent("Containers/Shared/AppGroup")
    func find() -> URL? {
      let all = (try? FileManager.default.contentsOfDirectory(at: groups, includingPropertiesForKeys: nil)) ?? []
      return all.first { group in
        let about = group.appendingPathComponent(".com.apple.mobile_container_manager.metadata.plist")
        return NSDictionary(contentsOf: about)?["MCMMetadataIdentifier"] as? String
          == "group.com.apple.FileProvider.LocalStorage"
      }?.appendingPathComponent("File Provider Storage")
    }
    if let there = find() { return there }
    // A new simulator has it once Files was open.
    let app = XCUIApplication(bundleIdentifier: "com.apple.DocumentsApp")
    app.launch()
    defer { app.terminate() }
    for _ in 0..<30 {
      if let there = find() { return there }
      Thread.sleep(forTimeInterval: 1)
    }
    return try XCTUnwrap(find(), "no place for On My iPhone")
  }
}
