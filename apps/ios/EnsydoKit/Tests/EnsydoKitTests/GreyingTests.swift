import Testing

@testable import EnsydoKit

// @feature:feedback.screenshot-take
struct GreyingTests {
  /// A picture at two pixels a point, to draw boxes in.
  private struct Paper {
    let width: Int, height: Int
    var pixels: [UInt8]

    init(_ width: Int, _ height: Int, _ ground: UInt8 = 255) {
      (self.width, self.height) = (width, height)
      pixels = (0..<width * height).flatMap { _ in [ground, ground, ground, 255] }
    }

    mutating func fill(_ x: Int, _ y: Int, _ w: Int, _ h: Int, _ ink: UInt8) {
      for py in y..<y + h {
        for px in x..<x + w { for c in 0..<3 { pixels[(py * width + px) * 4 + c] = ink } }
      }
    }

    /// Stripes, as a line of letters is.
    mutating func write(_ x: Int, _ y: Int, _ w: Int, _ ink: UInt8 = 0) {
      for at in stride(from: x, to: x + w, by: 8) { fill(at, y, 3, 20, ink) }
    }

    func ink(_ x: Int, _ y: Int) -> UInt8 { pixels[(y * width + x) * 4] }

    mutating func grey(_ keep: [Greying.Part] = []) {
      Greying.apply(&pixels, width: width, height: height, row: width * 4, scale: 2, keep: keep)
    }

    func inks(_ x: Int, _ y: Int, _ w: Int, _ h: Int) -> Set<UInt8> {
      Set((y..<y + h).flatMap { py in (x..<x + w).map { ink($0, py) } })
    }
  }

  @Test func aTextIsOneGreyBar() {
    var paper = Paper(400, 200)
    // Two words, one with a taller letter.
    paper.write(40, 60, 80)
    paper.write(150, 60, 60)
    paper.fill(60, 48, 3, 20, 0)
    paper.grey()
    #expect(paper.inks(40, 48, 170, 32) == [Greying.grey], "something of it can be told")
    #expect(paper.inks(300, 0, 100, 200) == [255], "the empty ground isn't as it was")
  }

  /// A page's name is taller than a line: neither its letters nor its words are to be told.
  @Test func aPagesNameIsOneBarToo() {
    var paper = Paper(600, 200)
    for at in stride(from: 40, to: 200, by: 12) { paper.fill(at, 70, 5, 50, 0) }
    for at in stride(from: 230, to: 400, by: 12) { paper.fill(at, 70, 5, 50, 0) }
    // One letter up, one down.
    paper.fill(76, 52, 5, 60, 0)
    paper.fill(388, 80, 5, 58, 0)
    paper.grey()
    #expect(paper.inks(40, 52, 353, 86) == [Greying.grey], "something of it can be told")
  }

  @Test func theAppsOwnTextStays() {
    var paper = Paper(400, 200)
    paper.write(40, 20, 80)
    paper.write(40, 120, 80)
    let before = paper.pixels
    paper.grey([.init(x: 40, y: 20, width: 80, height: 20)])
    #expect(Array(paper.pixels[0..<400 * 60 * 4]) == Array(before[0..<400 * 60 * 4]))
    #expect(paper.inks(40, 120, 80, 20) == [Greying.grey])
  }

  @Test func aTextBesideTheAppsOwnIsGrey() {
    var paper = Paper(400, 100)
    paper.write(40, 40, 80)
    paper.write(130, 40, 100)
    paper.grey([.init(x: 40, y: 40, width: 80, height: 20)])
    #expect(paper.inks(130, 40, 100, 20) == [Greying.grey])
    #expect(paper.ink(41, 45) == 0, "the app's own is covered")
  }

  /// Faint text, in light and in dark, and what's no text: a card on the page.
  @Test func faintTextIsGreyAndACardIsNot() {
    for (ground, ink) in [(255, 215), (28, 62)] as [(UInt8, UInt8)] {
      var paper = Paper(200, 100, ground)
      paper.write(40, 40, 80, ink)
      paper.grey()
      #expect(paper.inks(40, 40, 80, 20) == [Greying.grey], "\(ink) on \(ground)")
    }
    var card = Paper(200, 100, 246)
    card.fill(20, 20, 160, 60, 255)
    let before = card.pixels
    card.grey()
    #expect(card.pixels == before)
  }

  @Test func aTextAtThePicturesEdgeIsGreyToo() {
    var paper = Paper(203, 101)
    paper.write(170, 80, 32)
    paper.grey()
    #expect(!paper.inks(170, 80, 33, 21).contains(0))
  }

  @Test func whatTheUserNamedIsTheirs() {
    let own = Greying.own(
      ["Today", "Travel", "New task", " Done ", "Home", "", "Add a comment"],
      without: ["Travel", "Paint the\nHome office", "Donequickly", "a New tasklist"])
    #expect(own == ["Today", "New task", "Done", "Add a comment"])
    // As it's shown, not as it was written; and with nothing known, nothing is the app's.
    #expect(
      Greying.own(["Travel", "Home", "Sort by", "Done"], without: [
        "**Travel**", "🏠Home", "[Sort by](https://example.com)",
      ]) == ["Done"])
    #expect(Greying.own(["Done"], without: nil).isEmpty)
    #expect(Greying.isOwn("New  task ", own))
    #expect(!Greying.isOwn("New task: call the doctor", own))
    #expect(!Greying.isOwn("new task", own))
  }
}
