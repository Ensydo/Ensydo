import Foundation
import Testing

@testable import EnsydoKit

struct JSONTests {
  @Test func rawPartsKeepStringsAndNesting() {
    let text = #" [ {"a":"x,]\"}","b":[1,{"c":2}]} , 7,"é\\" ] "#
    #expect(RawJSON.elements(text) == [#"{"a":"x,]\"}","b":[1,{"c":2}]}"#, "7", #""é\\""#])
    #expect(RawJSON.field(RawJSON.elements(text)[0], "b") == #"[1,{"c":2}]"#)
    #expect(RawJSON.field(#"{"x":"id","id": 4}"#, "id") == "4")
    #expect(RawJSON.field("{}", "id") == nil)
    #expect(RawJSON.elements("[]").isEmpty)
  }

  @Test func equalKeysAreEqualText() throws {
    let a = try JSON(text: #"{"screen":"list","id":"a/b"}"#)
    #expect(a.text == ScreenKey.list("a/b").json.text)
    #expect(a.text == #"{"id":"a/b","screen":"list"}"#)
  }

  @Test func numbersStayWhole() throws {
    #expect(try JSON(text: "1797418800000").int == 1_797_418_800_000)
    #expect(try JSON(text: "[true,1,0.5,null]") == [.bool(true), .int(1), .double(0.5), .null])
  }

  @Test func nullIsNotPresent() throws {
    let some = try JSON(text: #"{"a":null,"b":0}"#)
    #expect(some["a"]?.present == Optional.none && some["c"]?.present == Optional.none)
    #expect(some["b"]?.present == .int(0))
  }

  /// A toast without a `next` says its `day`; a change without an undo offers none.
  @Test func aNullInAnAnswerIsPassedOver() throws {
    let day = #"{"date":"2026-12-29","time":null,"days":1,"word":"tomorrow"}"#
    let said = try JSON(
      text: #"{"call":"batch","undo":{"undo":1,"toast":{"kind":"scheduled","next":null,"day":\#(day)}}}"#)
    let next = try JSON(
      text: #"{"call":"batch","undo":{"undo":1,"toast":{"kind":"scheduled","next":\#(day)}}}"#)
    #expect(Undoable(call: said)?.next?.word == .tomorrow)
    #expect(Undoable(call: next)?.next?.word == .tomorrow)
    #expect(
      Undoable.routineSet(try JSON(text: #"{"call":"routineSet","id":"r","undo":null}"#)) == nil)
  }

  @Test func aServerRequestTakesItsBodyFromTheBytes() throws {
    let effect =
      #"{"effect":"server","op":"fetch","method":"POST","path":"/sync","headers":[["a","b"]],"body":{"$bytes":[1,2]}}"#
    let r = try #require(Driver.request(effect, Data([9, 1, 2, 3])))
    #expect(r.method == "POST")
    #expect(r.body == Data([1, 2]))
    #expect(r.headers.first?.0 == "a")
    // Outside the bytes: refused, not a crash.
    #expect(Driver.request(effect, Data([9])) == nil)
  }
}
