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
    app.launch()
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
    /// `boxes`: at sign-up, where the sixth digit sends it, and the page may be gone at once.
    func type(_ code: String, boxes: Bool = false) {
      see(digits, "the field for the code")
      // Not while the server is still asked.
      XCTAssert(digits.wait(for: \.isEnabled, toEqual: true, timeout: 30), "the form stays busy")
      digits.tap()
      let left = (digits.stringValue ?? "").count
      if left > 0 { digits.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: left)) }
      if boxes { return digits.typeText(code) }
      digits.enter(code)
      digits.typeText("\n")
    }
    /// One that isn't it: refused in words.
    func refused(_ code: String, boxes: Bool = false) {
      type(code, boxes: boxes)
      see(problem, "that it's another code")
    }

    let first = app.textFields["email"]
    see(first, "the email field")
    first.tap()
    first.enter(address)
    secret.tap()
    secret.enter(password)
    app.buttons["sign up now"].tap()
    see(digits, "the field for the code")
    answerPasswordQuestion(in: app)
    let mailed = try code(in: mails, to: address)
    refused(mailed == "123456" ? "654321" : "123456", boxes: true)
    type(mailed, boxes: true)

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

  /// The newest link for a new password mailed to `address`, once there are `count` of them; https,
  /// as a person's is, and to the server's address the app was given.
  @MainActor private func resetLink(in mails: String, to address: String, count: Int) throws -> String {
    let folder = URL(filePath: mails).appending(path: address)
    for _ in 0..<60 {
      let all = ((try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [])
        .filter { $0.pathExtension == "txt" }
        .sorted { $0.lastPathComponent < $1.lastPathComponent }
        .compactMap { try? String(contentsOf: $0, encoding: .utf8) }
        .compactMap { $0.firstMatch(of: /http:\/\/[^\/\s]+(\/reset-password#\S+)/)?.output.1 }
      if all.count >= count, let last = all.last { return String(last) }
      Thread.sleep(forTimeInterval: 1)
    }
    XCTFail("no link mailed to \(address)")
    return ""
  }

  /// Types `text` in place of `wrong`, which is in the field. Emptied first: a tap may leave the
  /// cursor before the text, where deleting does nothing.
  @MainActor private func retype(_ wrong: String, as text: String, in field: XCUIElement) {
    func left() -> Bool { (field.value as? String)?.contains(wrong) == true }
    XCTAssert(left(), "it's not in the field: \(wrong)")
    for _ in 0..<5 where left() {
      field.coordinate(withNormalizedOffset: CGVector(dx: 0.95, dy: 0.5)).tap()
      field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: wrong.count))
    }
    XCTAssertFalse(left(), "it can't be deleted: \(wrong)")
    field.typeText(text)
  }

  // @feature:account.forgot-password
  // @feature:account.reset-recovery-key
  // @feature:account.start-over
  /// A forgotten password twice: the recovery key brings the tasks back, and without it the account
  /// starts over empty, with a key of its own.
  @MainActor func testForgottenPassword() throws {
    let env = ProcessInfo.processInfo.environment
    guard let server = env["ENSYDO_MAIL_SERVER"], let mails = env["ENSYDO_MAILS"] else {
      throw XCTSkip("no server that mails")
    }
    let host = try XCTUnwrap(URLComponents(string: server))
    let origin = try "http://\(XCTUnwrap(host.host)):\(XCTUnwrap(host.port))"
    var app = XCUIApplication()
    /// A phone that knows nothing: every start of a throwaway profile is an empty one.
    func start(_ step: String) {
      app.terminate()
      app = XCUIApplication()
      app.launchArguments = [
        "-fresh", "YES", "-signin", step, "-server", server, "-typedpassword", "YES",
      ]
      app.launch()
    }
    func see(_ e: XCUIElement, _ what: String) { seePastQuestions(e, what, in: app) }
    func picture(_ name: String) {
      let picture = XCTAttachment(screenshot: app.screenshot())
      picture.name = name
      picture.lifetime = .keepAlways
      add(picture)
    }
    func fill(_ field: XCUIElement, _ text: String, _ what: String) {
      see(field, what)
      field.tap()
      field.enter(text)
    }
    let address = "ios-reset-\(Int.random(in: 100_000...999_999))@example.test"
    /// From "Forgot password?" to the page that asks for the key.
    func follow(_ count: Int) throws {
      start("forgot")
      fill(app.textFields["email"], address, "the email field")
      picture("reset-ask-\(count)")
      app.buttons["Send link"].tap()
      let field = app.textFields["reset link"]
      see(field, "the field for the link")
      picture("reset-sent-\(count)")
      // Not in what a failure says: the link opens the account.
      let link = try origin + resetLink(in: mails, to: address, count: count)
      field.tap()
      field.typeText(link)
      field.typeText("\n")
      see(app.field("recovery key"), "the field for the recovery key")
      picture("reset-key-\(count)")
    }
    func newPassword(_ password: String) {
      fill(app.secureTextFields["new password"], password, "the new password's field")
      picture("reset-password")
      app.buttons["set password"].tap()
    }

    start("signup")
    fill(app.textFields["email"], address, "the email field")
    fill(app.secureTextFields["password"], "a long Enough one 42", "the password field")
    app.buttons["sign up now"].tap()
    let digits = app.textFields["code"]
    see(digits, "the field for the code")
    answerPasswordQuestion(in: app)
    digits.tap()
    // The sixth digit sends it.
    digits.typeText(try code(in: mails, to: address))
    let shown = app.any("key")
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
    let browse = app.tabBars.buttons["Browse"]
    see(browse, "the app itself")
    app.buttons["add"].firstMatch.tap()
    let task = app.field("new task")
    see(task, "quick add")
    task.enter("Kept through a reset")
    task.typeText("\n")
    see(app.buttons["check Kept through a reset"], "the new task")
    browse.tap()
    see(app.buttons["account"], "the account's button")
    app.buttons["account"].tap()
    see(app.staticTexts["Everything is on the server."], "that it's synced")

    // With the key: one that isn't it first.
    try follow(1)
    let asked = app.field("recovery key")
    asked.tap()
    asked.typeText("ABCD")
    app.buttons["Continue"].tap()
    see(app.staticTexts["problem"], "that it's not the key")
    retype("ABCD", as: key, in: asked)
    app.buttons["Continue"].tap()
    newPassword("another Long one 43")
    see(app.buttons["check Kept through a reset"], "the task from before")
    picture("reset-done")

    // And without it.
    try follow(2)
    app.buttons["I don’t have my recovery key"].tap()
    let understood = app.switches["understood"]
    see(understood, "what goes")
    XCTAssertFalse(app.buttons["start over"].isEnabled, "it starts over unasked")
    // The row is a switch to iOS too, but only the one in it turns.
    understood.switches.firstMatch.tap()
    XCTAssert(
      app.buttons["start over"].wait(for: \.isEnabled, toEqual: true, timeout: 10),
      "understood, and still off")
    picture("reset-start-over")
    app.buttons["start over"].tap()
    newPassword("a third Long one 44")
    see(app.any("key"), "the new recovery key")
    let fresh = try XCTUnwrap(app.any("key").value as? String)
    XCTAssertFalse(fresh == key, "the old key is shown again")
  }
}
