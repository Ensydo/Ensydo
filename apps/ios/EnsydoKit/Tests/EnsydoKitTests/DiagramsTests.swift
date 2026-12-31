import Foundation
import Testing

@testable import EnsydoKit

// @feature:tasks.description-diagrams
@MainActor @Suite struct DiagramsTests {
  private final class Fake: DiagramRenderer {
    var asked: [String] = []
    var answers: [String: DiagramAnswer] = [:]
    private(set) var most = 0
    private var now = 0

    func draw(_ source: String, _: DiagramTheme) async -> DiagramAnswer {
      asked.append(source)
      now += 1
      most = max(most, now)
      try? await Task.sleep(for: .milliseconds(5))
      now -= 1
      return answers[source] ?? .drawn(Data(count: 10), width: 100, height: 50)
    }
  }

  private func theme(dark: Bool = false) -> DiagramTheme {
    DiagramTheme(
      dark: dark, background: "#ffffff", foreground: "#0a0a0a", muted: "#f5f5f5", mutedForeground: "#737373",
      border: "#e5e5e5", card: "#ffffff")
  }

  @Test func eachIsDrawnOnceAndOneAtATime() async {
    let page = Fake()
    let diagrams = Diagrams(page)
    async let a = diagrams.draw("a", theme())
    async let same = diagrams.draw("a", theme())
    async let b = diagrams.draw("b", theme())
    #expect(await [a, same, b].allSatisfy { $0 != .failed })
    #expect(page.asked.sorted() == ["a", "b"] && page.most == 1)
    _ = await diagrams.draw("a", theme())
    #expect(page.asked.count == 2)
    #expect(diagrams.known("a", theme()) != nil && diagrams.size("a")?.width == 100)

    // Another look is another picture, of the same size.
    #expect(diagrams.known("a", theme(dark: true)) == nil)
    _ = await diagrams.draw("a", theme(dark: true))
    #expect(page.asked.count == 3)
  }

  @Test func whatCantBeDrawnIsRememberedButNotAPageThatWasAway() async {
    let page = Fake()
    let diagrams = Diagrams(page)
    page.answers = ["bad": .failed, "later": .away]
    #expect(await diagrams.draw("bad", theme()) == .failed)
    #expect(await diagrams.draw("later", theme()) == .away)
    page.answers = [:]
    #expect(await diagrams.draw("bad", theme()) == .failed)
    #expect(await diagrams.draw("later", theme()) != .away)
    #expect(page.asked == ["bad", "later", "later"])
  }

  @Test func theNewestStay() async {
    let diagrams = Diagrams(Fake(), most: 25)
    for source in ["a", "b"] { _ = await diagrams.draw(source, theme()) }
    _ = await diagrams.draw("a", theme())
    _ = await diagrams.draw("c", theme())
    #expect(diagrams.known("b", theme()) == nil)
    #expect(diagrams.known("a", theme()) != nil && diagrams.known("c", theme()) != nil)
    // Its place is still known.
    #expect(diagrams.size("b") != nil)
  }

  @Test func thePagesAnswerIsRead() {
    #expect(
      DiagramAnswer(page: #"{"id":1,"png":"AAEC","width":120.5,"height":40}"#)
        == .drawn(Data([0, 1, 2]), width: 120.5, height: 40))
    for bad in [
      #"{"id":1,"error":"Parse error"}"#, #"{"png":"","width":1,"height":1}"#, #"{"png":"AAEC","width":0,"height":1}"#,
      "nonsense",
    ] { #expect(DiagramAnswer(page: bad) == .failed) }
  }

  @Test func aMermaidBlockIsADiagram() throws {
    let note = try #require(
      NoteText("Plan\n\n```mermaid\ngraph TD\n  A --> B\n```\n\n```js\nlet a = 1\n```", server: nil))
    let lines = note.blocks.compactMap { if case .line(let line) = $0 { line } else { nil } }
    #expect(lines.map(\.diagram) == [false, true, false])
    #expect(lines[1].text == "graph TD\n  A --> B" && lines[1].kind == .code)
  }
}
