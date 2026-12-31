import XCTest

extension XCTestCase {
  /// With what there was instead, when another app's screen isn't as it was.
  @MainActor func seeIn(_ other: XCUIApplication, _ e: XCUIElement, _ what: String) {
    if !e.waitForExistence(timeout: 15) { XCTFail("not there: \(what)\n\(other.debugDescription)") }
  }

  /// Picks Ensydo in the share sheet `other` has open.
  @MainActor func shareToEnsydo(_ other: XCUIApplication) {
    let ours = other.descendants(matching: .any).matching(
      NSPredicate(format: "label == 'Ensydo' AND elementType IN {%d, %d}",
        XCUIElement.ElementType.cell.rawValue, XCUIElement.ElementType.button.rawValue)).firstMatch
    // iOS fills the sheet from a process of its own, which starts slowly the first time.
    let filled = other.otherElements["ActivityListView"].cells.firstMatch
    if !filled.waitForExistence(timeout: 90) {
      XCTFail("the share sheet stayed empty\n\(other.debugDescription)")
    }
    seeIn(other, ours, "Ensydo in the share sheet")
    // Tapped while the sheet still moves, it's missed.
    Thread.sleep(forTimeInterval: 1)
    ours.tap()
  }
}
