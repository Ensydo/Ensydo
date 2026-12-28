import XCTest

/// Settings › Appearance: what's picked there shows at once, behind the sheet too.
nonisolated extension TourTests {
  // @feature:settings.theme
  // @feature:settings.density
  // @feature:settings.sidebar-counts
  // @feature:settings.notes-view
  // @feature:lists.progress
  @MainActor func testAppearance() throws {
    let app = XCUIApplication()
    app.launchArguments = [
      "-demo", "YES", "-tab", "lists", "-settings", "appearance", "-theme", "light",
    ]
    app.launch()

    let ivory = app.buttons["background ivory"]
    XCTAssert(ivory.waitForExistence(timeout: 20), "no page colours")
    XCTAssert(app.buttons["background white"].isSelected)
    ivory.tap()
    expectation(for: NSPredicate(format: "isSelected == YES"), evaluatedWith: ivory)
    waitForExpectations(timeout: 5)

    let compact = app.segmentedControls["density"].buttons["Compact"]
    compact.tap()
    XCTAssert(compact.isSelected)

    let progress = app.switches["show progress"].firstMatch
    if !progress.isHittable { app.swipeUp() }
    progress.switches.firstMatch.tap()
    let notes = app.switches["notes view"].firstMatch
    if !notes.isHittable { app.swipeUp() }
    notes.switches.firstMatch.tap()

    app.buttons["Done"].firstMatch.tap()
    let pie = app.descendants(matching: .any).matching(
      NSPredicate(format: "label ENDSWITH '% done'"))
    XCTAssert(pie.firstMatch.waitForExistence(timeout: 10), "no list says how far it is")
    XCTAssertFalse(app.buttons["notes"].exists, "Notes is still among the places")
    // Once the sheet is gone.
    Thread.sleep(forTimeInterval: 1.5)
    let page = try pixel(app.screenshot().image, x: 0.005, y: 0.5)
    for (there, should) in zip(page, [0xFE, 0xFB, 0xF5]) {
      XCTAssertLessThanOrEqual(abs(Int(there) - should), 2, "the page isn't ivory: \(page)")
    }
  }

  /// The colour at a share of the picture's width and height, in sRGB.
  @MainActor private func pixel(_ image: UIImage, x: CGFloat, y: CGFloat) throws -> [UInt8] {
    let whole = try XCTUnwrap(image.cgImage)
    let at = CGRect(
      x: (CGFloat(whole.width) * x).rounded(), y: (CGFloat(whole.height) * y).rounded(),
      width: 1, height: 1)
    let one = try XCTUnwrap(whole.cropping(to: at))
    var bytes = [UInt8](repeating: 0, count: 4)
    try bytes.withUnsafeMutableBytes { place in
      let context = try XCTUnwrap(
        CGContext(
          data: place.baseAddress, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4,
          space: XCTUnwrap(CGColorSpace(name: CGColorSpace.sRGB)),
          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
      context.draw(one, in: CGRect(x: 0, y: 0, width: 1, height: 1))
    }
    return Array(bytes.prefix(3))
  }
}
