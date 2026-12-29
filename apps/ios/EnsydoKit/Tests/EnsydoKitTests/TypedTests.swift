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
}
