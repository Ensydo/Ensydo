import XCTest

/// An account on a server that mails codes: made with one, then moved to another address with one.
/// inspect/inspect.sh gives the server and the folder its mails go to. Without them: skipped.
nonisolated final class MailedCodeTests: XCTestCase {
  override func setUp() { continueAfterFailure = false }

  /// The code in the mail to `address` after the first `known`, once it came.
  @MainActor private func code(in mails: String, to address: String, after known: Int = 0) throws -> String {
    let folder = URL(filePath: mails).appending(path: address)
    for _ in 0..<60 {
      let all = ((try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [])
        .filter { $0.pathExtension == "txt" }
        .sorted { $0.lastPathComponent < $1.lastPathComponent }
      if all.count > known {
        let text = try String(contentsOf: all[known], encoding: .utf8)
        return String(try XCTUnwrap(text.firstMatch(of: /\b\d{6}\b/), "no code in: \(text)").output)
      }
      Thread.sleep(forTimeInterval: 1)
    }
    XCTFail("no mail to \(address)")
    return ""
  }

  // @feature:account.sign-up
  // @feature:account.change-email
  @MainActor func testSignUpAndMoveWithMailedCodes() throws {
    let env = ProcessInfo.processInfo.environment
    guard let server = env["ENSYDO_MAIL_SERVER"], let mails = env["ENSYDO_MAILS"] else {
      throw XCTSkip("no server that mails")
    }
    let app = XCUIApplication()
    app.launchArguments = [
      "-fresh", "YES", "-signin", "signup", "-server", server, "-typedpassword", "YES",
    ]
    app.launchUncopied()
    func see(_ e: XCUIElement, _ what: String) {
      seePastQuestions(e, what, in: app)
    }
    func picture(_ name: String) {
      let picture = XCTAttachment(screenshot: app.screenshot())
      picture.name = name
      picture.lifetime = .keepAlways
      add(picture)
    }
    let password = "a long Enough one 42"
    let address = "ios-mail-\(Int.random(in: 100_000...999_999))@example.test"
    let secret = app.secureTextFields["password"]
    let digits = app.textFields["code"]
    let problem = app.staticTexts["problem"]
    func type(_ code: String) {
      see(digits, "the field for the code")
      // Not while the server is still asked.
      XCTAssert(digits.wait(for: \.isEnabled, toEqual: true, timeout: 30), "the form stays busy")
      digits.tap()
      let left = (digits.stringValue ?? "").count
      if left > 0 { digits.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: left)) }
      digits.enter(code)
      digits.typeText("\n")
    }
    /// One that isn't it: refused in words.
    func refused(_ code: String) {
      type(code)
      see(problem, "that it's another code")
    }

    let first = app.textFields["email"]
    see(first, "the email field")
    first.tap()
    first.enter(address)
    secret.tap()
    secret.enter(password)
    app.buttons["sign up now"].tap()
    let mailed = try code(in: mails, to: address)
    refused(mailed == "123456" ? "654321" : "123456")
    type(mailed)

    let shown = app.descendants(matching: .any)["key"].firstMatch
    see(shown, "the recovery key")
    answerPasswordQuestion(in: app)
    let key = try XCTUnwrap(shown.value as? String)
    see(app.buttons["key saved"], "that the key is saved")
    app.buttons["key saved"].tap()
    let typed = app.field("recovery key")
    see(typed, "the field for the key")
    typed.tap()
    typed.typeText(key)
    app.buttons["key done"].tap()
    see(app.tabBars.buttons["Browse"], "the app itself")

    app.tabBars.buttons["Browse"].tap()
    see(app.buttons["account"], "the account's button")
    app.buttons["account"].tap()
    see(app.buttons["settings"], "the way to the settings")
    app.buttons["settings"].tap()
    let privacy = app.buttons["settings privacy"]
    _ = privacy.waitForExistence(timeout: 15)
    for _ in 0..<6 where !(privacy.exists && privacy.isHittable) { app.swipeUp() }
    see(privacy, "Privacy & security")
    privacy.tap()
    see(app.buttons["change email"], "Change email")
    app.buttons["change email"].tap()

    // A wrong password first.
    let next = "new-\(address)"
    let to = app.textFields["new email"]
    see(to, "the new address")
    to.tap()
    to.enter(next)
    secret.tap()
    secret.enter("not this one")
    secret.typeText("\n")
    see(problem, "that it's not the password")
    XCTAssertEqual(to.stringValue, next, "the address has to be typed again")
    picture("change-email-wrong-password")
    secret.tap()
    secret.enter(password)
    secret.typeText("\n")
    let sent = try code(in: mails, to: next)
    see(digits, "the field for the code")
    picture("change-email-code")
    // The newest code is the one that counts.
    app.buttons["Send a new code"].tap()
    let newest = try code(in: mails, to: next, after: 1)
    if newest != sent { refused(sent) }
    type(newest)
    XCTAssert(digits.waitForNonExistence(timeout: 30), "the sheet is still open")
    see(app.staticTexts["Done: you log in with \(next) now."], "that it moved")
    picture("change-email-done")
  }
}
