import Foundation
import Testing

@testable import EnsydoKit

@Suite struct AccountWordsTests {
  // @feature:backup.recovery-key
  @Test func aRecoveryKeyIsTheSameHoweverItsTyped() {
    let shown = "7K2M-9QXD-4HTB-W3RN-E8VC-5YPG-6JZA-T1FS"
    #expect(Session.sameKey(shown, shown))
    #expect(Session.sameKey("7k2m9qxd 4htbw3rn e8vc5ypg 6jzat1fs", shown))
    #expect(!Session.sameKey("7K2M-9QXD-4HTB-W3RN-E8VC-5YPG-6JZA-T1FT", shown))
    #expect(!Session.sameKey("", shown))
  }

  // @feature:account.privacy-note
  @Test func aServerSaysWhoRunsIt() throws {
    let told = try JSON(
      text: #"{"operator":{"name":"Ada","email":""},"telemetry":"none","email":false,"usageStats":true}"#)
    #expect(
      ServerNote.read(told)
        == ServerNote(
          operatorName: "Ada", operatorEmail: nil, diagnostics: .none, sendsEmail: false,
          usageStats: true))
    // An older server says less.
    #expect(
      ServerNote.read(try JSON(text: "{}"))
        == ServerNote(operatorName: nil, operatorEmail: nil, diagnostics: .off, sendsEmail: true))
  }
}
