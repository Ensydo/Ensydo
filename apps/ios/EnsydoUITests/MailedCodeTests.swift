import XCTest

/// Accounts on a server that mails: one made with a code, then moved to another address with one, and
/// one made with an invitation's link.
/// inspect/inspect.sh gives the server and the folder its mails go to. Without them: skipped.
nonisolated final class MailedCodeTests: XCTestCase {
  override func setUp() { continueAfterFailure = false }

  /// The mail to `address` after the first `known`, once it came.
  @MainActor private func mail(in mails: String, to address: String, after known: Int = 0) throws -> String {
    let folder = URL(filePath: mails).appending(path: address)
    for _ in 0..<60 {
      let all = ((try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [])
        .filter { $0.pathExtension == "txt" }
        .sorted { $0.lastPathComponent < $1.lastPathComponent }
      if all.count > known { return try String(contentsOf: all[known], encoding: .utf8) }
      Thread.sleep(forTimeInterval: 1)
    }
    XCTFail("no mail to \(address)")
    return ""
  }

  /// The code in it.
  @MainActor private func code(in mails: String, to address: String, after known: Int = 0) throws -> String {
    let text = try mail(in: mails, to: address, after: known)
    return String(try XCTUnwrap(text.firstMatch(of: /\b\d{6}\b/), "no code in: \(text)").output)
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

    try keepRecoveryKey(in: app)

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

  // @feature:share.invite-by-email
  // @feature:account.sign-up-invite-only
  // @feature:share.invitations
  /// Ann shares a list with Ben, who has no account: from the link he's mailed to its task on his
  /// phone. One phone plays both in turn, a new one each time, so both also log in again.
  @MainActor func testAnInvitationsLinkLeadsToTheSharedList() throws {
    let env = ProcessInfo.processInfo.environment
    guard let server = env["ENSYDO_MAIL_SERVER"], let mails = env["ENSYDO_MAILS"] else {
      throw XCTSkip("no server that mails")
    }
    let password = "a long Enough one 42"
    let ann = "ios-ann-\(Int.random(in: 100_000...999_999))@example.test"
    let ben = "ben-\(ann)"
    let list = "Summer at the lake"
    var app = XCUIApplication()
    func see(_ e: XCUIElement, _ what: String) { seePastQuestions(e, what, in: app) }
    func fill(_ field: XCUIElement, _ words: String, _ what: String) {
      see(field, what)
      field.tap()
      field.enter(words)
    }
    func picture(_ name: String) {
      let picture = XCTAttachment(screenshot: app.screenshot())
      picture.name = name
      picture.lifetime = .keepAlways
      add(picture)
    }
    /// A new phone, with its log-in open at `step`.
    func phone(_ step: String) {
      app.terminate()
      app = XCUIApplication()
      app.launchArguments = [
        "-fresh", "YES", "-signin", step, "-server", server, "-typedpassword", "YES", "-tab", "inbox",
      ]
      app.launch()
    }
    func logIn(_ email: String) {
      phone("YES")
      fill(app.textFields["email"], email, "the email field")
      fill(app.secureTextFields["password"], password, "the password's field")
      app.buttons["sign in now"].tap()
      see(app.tabBars.buttons["Browse"], "the app itself")
      answerPasswordQuestion(in: app)
    }
    func openList() {
      app.tabBars.buttons["Browse"].tap()
      let row = app.buttons["list \(list)"]
      XCTAssert(row.waitForExistence(timeout: 90), "the list isn't here")
      see(row, "the list")
      row.tap()
    }

    // Ann's account, her list and its task.
    phone("signup")
    fill(app.textFields["email"], ann, "the email field")
    fill(app.secureTextFields["password"], password, "the password's field")
    app.buttons["sign up now"].tap()
    let digits = app.textFields["code"]
    let sent = try code(in: mails, to: ann)
    fill(digits, sent, "the field for the code")
    digits.typeText("\n")
    try keepRecoveryKey(in: app)
    app.tabBars.buttons["Browse"].tap()
    let newList = app.buttons["new list"]
    _ = newList.waitForExistence(timeout: 15)
    for _ in 0..<4 where !(newList.exists && newList.isHittable) { app.swipeUp() }
    see(newList, "New list")
    newList.tap()
    fill(app.textFields["list name"], list, "its name")
    app.buttons["save list"].tap()
    see(app.buttons["list menu"], "the new list")
    app.buttons["add"].firstMatch.tap()
    let task = app.field("new task")
    fill(task, "Book the cabin", "quick add")
    task.typeText("\n")
    see(app.buttons["check Book the cabin"], "its task")

    // Ben has no account: asked first, then he's mailed.
    see(app.buttons["list menu"], "the list's menu")
    app.buttons["list menu"].tap()
    see(app.buttons["share list"], "Share")
    app.buttons["share list"].tap()
    fill(app.textFields["invite email"], ben, "whom to invite")
    app.textFields["invite email"].typeText("\n")
    see(app.buttons["Invite \(ben)"], "the question first")
    picture("invite-question")
    app.buttons["Invite \(ben)"].tap()
    see(app.buttons["Withdraw the invitation to \(ben)"], "that he's invited")
    picture("invited")

    // The app takes a mail's link over https only. This server has none: its join page's own link to
    // the app, which may name this machine, stands in its place.
    let mailed = try mail(in: mails, to: ben)
    let token = try XCTUnwrap(
      mailed.firstMatch(of: /http:\/\/\S+\/join#token=(\S+)/), "no link in: \(mailed)").output.1
    phone("invitation")
    fill(
      app.textFields["invitation"], "com.ensydo.app://join?server=\(server)&token=\(token)",
      "the field for the link")
    app.buttons["Continue"].tap()
    let secret = app.secureTextFields["password"]
    see(secret, "the sign-up")
    XCTAssertEqual(app.textFields["email"].stringValue, ben, "it doesn't know who's invited")
    picture("invited-sign-up")
    fill(secret, password, "the password's field")
    app.buttons["sign up now"].tap()
    // The link came by email: no code.
    try keepRecoveryKey(in: app)
    let show = app.buttons["Show"]
    see(show, "that Ann wants to share a list")
    picture("request")
    show.tap()
    see(app.any("Security code"), "Ann's security code")
    picture("request-code")
    app.buttons["Accept"].tap()
    let joining = app.descendants(matching: .any).matching(NSPredicate(format: "label BEGINSWITH 'Joining '"))
    see(joining.firstMatch, "that he's joining")

    // Ann's app sends him the list by itself. Until then he's only an address there; after it, someone
    // who's invited.
    logIn(ann)
    openList()
    see(app.buttons["list menu"], "the list")
    app.buttons["list menu"].tap()
    see(app.buttons["share list"], "Share")
    app.buttons["share list"].tap()
    let known = app.descendants(matching: .any).matching(
      NSPredicate(format: "label CONTAINS %@ AND label CONTAINS 'waiting for them to join'",
        String(ben.prefix { $0 != "@" })))
    XCTAssert(known.firstMatch.waitForExistence(timeout: 90), "the list never went to him")
    picture("sent")

    logIn(ben)
    openList()
    XCTAssert(
      app.buttons["check Book the cabin"].waitForExistence(timeout: 60), "its task isn't here")
    picture("shared-list")
  }
}

extension XCTestCase {
  /// A new account's first page: its key is read, called saved and typed in again.
  @MainActor func keepRecoveryKey(in app: XCUIApplication) throws {
    func see(_ e: XCUIElement, _ what: String) { seePastQuestions(e, what, in: app) }
    let shown = app.any("key")
    see(shown, "the recovery key")
    answerPasswordQuestion(in: app)
    let key = try XCTUnwrap(shown.stringValue)
    see(app.buttons["key saved"], "that the key is saved")
    app.buttons["key saved"].tap()
    let typed = app.field("recovery key")
    see(typed, "the field for the key")
    typed.tap()
    typed.typeText(key)
    app.buttons["key done"].tap()
    see(app.tabBars.buttons["Browse"], "the app itself")
  }
}
