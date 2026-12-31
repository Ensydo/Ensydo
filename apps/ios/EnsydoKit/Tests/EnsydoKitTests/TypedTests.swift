import Testing

@testable import EnsydoKit

@Suite struct TypedTests {
  @Test func anOpenFieldTakesWhatAnotherDeviceWrote() {
    var notes = Typed("Keys")
    notes.follow("Keys at number 4", typing: true)
    #expect(notes.text == "Keys at number 4")
    #expect(notes.take() == nil)
  }

  @Test func whatIsTypedStaysAndIsWrittenOnce() {
    var notes = Typed("Keys")
    notes.text = "Keys, please"
    notes.follow("Keys at number 4", typing: true)
    #expect(notes.text == "Keys, please")
    #expect(notes.take() == "Keys, please")
    #expect(notes.take() == nil)
  }

  @Test func whatIsTypedKnowsTheTextItWasTypedOver() {
    var notes = Typed("Keys")
    notes.text = "Keys, please"
    // Another device's change waits: what's typed isn't over that one.
    notes.follow("Keys at number 4", typing: true)
    #expect(notes.over == "Keys")
    #expect(notes.take() == "Keys, please")
    notes.text = "Keys, please!"
    #expect(notes.over == "Keys, please")
  }

  @Test func afterItsOwnWriteItFollowsAgain() {
    var notes = Typed("Keys")
    notes.text = "Keys 1"
    #expect(notes.take() == "Keys 1")
    // Something else about the task changed first.
    notes.follow("Keys", typing: true)
    #expect(notes.text == "Keys 1")
    notes.follow("Keys 1", typing: true)
    notes.follow("Keys 2", typing: true)
    #expect(notes.text == "Keys 2")
    #expect(notes.take() == nil)
  }

  @Test func typingOnOverAWriteOnItsWay() {
    var notes = Typed("Keys")
    notes.text = "Keys 1"
    #expect(notes.take() == "Keys 1")
    // Back to how it was: that's a change too by now.
    notes.text = "Keys"
    notes.follow("Keys 1", typing: true)
    #expect(notes.text == "Keys")
    #expect(notes.take() == "Keys")
  }

  @Test func leftItTakesWhatIsStored() {
    var notes = Typed("Keys")
    notes.text = "Keys 1"
    notes.follow("Keys 2", typing: false)
    #expect(notes.text == "Keys 2")
    #expect(!notes.changed)
  }

  @Test func aNameLeftAsItOpenedIsNotWritten() {
    var name = Typed("Bath")
    #expect(name.take(cleaned: Typed.trimmed) == nil)
    name.text = "Bath "
    #expect(name.take(cleaned: Typed.trimmed) == nil)
    #expect(name.text == "Bath")
    name.text = " Bathroom "
    #expect(name.take(cleaned: Typed.trimmed) == "Bathroom")
    #expect(name.take(cleaned: Typed.trimmed) == nil)
  }

  @Test func aFieldInFocusThatNobodyTypedInKeepsAnotherDevicesName() {
    var name = Typed("Kai")
    name.follow("Kai B.", typing: true)
    #expect(name.text == "Kai B.")
    #expect(name.take(cleaned: Typed.trimmed) == nil)
    // The letters as they're stored aren't a change by themselves.
    var letters = Typed("kb")
    #expect(letters.take(cleaned: { $0.uppercased() }) == nil)
  }

  // A comment's edit: what its card closed over, and what couldn't be saved.

  private func typed(_ text: String, over: String = "stored") -> Typed {
    var typed = Typed(over)
    typed.text = text
    return typed
  }

  private func failed(_ text: String) -> CommentEdit {
    CommentEdit(comment: "c", task: "t", at: nil, text: text, over: "stored")
  }

  // @feature:comments.reply-edit-delete
  @Test func aFailedCommentEditIsInItsFieldAgain() {
    let now = Typed.resumed(nil, failed: failed("failed"))
    #expect(now.field == typed("failed"))
    #expect(now.field?.over == "stored")
    #expect(now.reopened)
    // Also in a field that's merely open.
    #expect(Typed.resumed(Typed("stored"), failed: failed("failed")).field == typed("failed"))
    let none = Typed.resumed(nil, failed: nil)
    #expect(none.field == nil && !none.reopened)
  }

  // @feature:comments.reply-edit-delete
  @Test func ofTwoCommentEditsTheFailedOneWaits() {
    let first = Typed.resumed(nil, kept: typed("closed over"), failed: failed("failed"))
    #expect(first.field == typed("closed over"))
    #expect(!first.reopened)
    // Saved or cancelled: its turn.
    let then = Typed.resumed(nil, failed: failed("failed"))
    #expect(then.field == typed("failed") && then.reopened)
  }
}
