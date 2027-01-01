import Foundation
import Testing

@testable import EnsydoKit

struct TitleGlideTests {
  private let sizes: [CGFloat] = [34, 43]

  @Test func itGoesWithTheFinger() {
    let glide = TitleGlide(way: 54, back: true, size: 34, small: 18)
    #expect(glide.at(0) == .init(x: 16, y: 0, scale: 1))
    #expect(glide.at(20).y == -20)
    #expect(glide.at(-30) == .init(x: 16, y: 30, scale: 1))
    #expect(glide.at(54) == glide.at(900))
    #expect(glide.at(54).x == 68)
    #expect(abs(glide.at(54).scale * 34 - 18) < 0.001)
  }

  @Test func withoutABackButtonItStaysAtTheSide() {
    let glide = TitleGlide(way: 54, back: false, size: 34, small: 18)
    #expect((0...54).allSatisfy { glide.at(CGFloat($0)).x == 16 })
  }

  /// An iPad's window with its own three buttons where the bar begins.
  @Test func itEndsAfterTheWindowsButtons() {
    let tab = TitleGlide(way: 54, back: false, size: 34, small: 18, lead: 66)
    #expect(tab.at(0).x == 16)
    #expect(tab.at(54).x == 70)
    // Browse's column: its name whole between them and its three buttons.
    #expect(tab.room(in: 302, tools: 144) * tab.small >= 62)
    let list = TitleGlide(way: 54, back: true, size: 34, small: 18, lead: 63)
    #expect(list.at(0).x == 16)
    #expect(list.at(54).x == 131)
    #expect(list.room(in: 375, tools: 100) < tab.room(in: 375, tools: 100))
    #expect(list.room(in: 375, tools: 100) > 150)
    // In the middle of a wide page the name is past them already.
    let wide = TitleGlide(way: 54, back: false, size: 34, small: 18, side: 120, lead: 63)
    #expect(wide.at(54).x == 120)
  }

  /// "Browse" fits between the window's buttons and the column's own, "Übersicht" doesn't.
  @Test func aTabsNameIsNeverCutOffBesideTheWindowsButtons() {
    let column = TitleGlide(way: 54, back: false, size: 34, small: 18, lead: 66)
    #expect(column.whole)
    #expect(column.room(in: 302, tools: 144) > 116)
    #expect(column.room(in: 302, tools: 144) < 150)
    // A list's name may be long: it ends in an ellipsis, as on the iPhone.
    #expect(!TitleGlide(way: 54, back: true, size: 34, small: 18, lead: 66).whole)
    #expect(!TitleGlide(way: 54, back: false, size: 34, small: 18).whole)
  }

  @Test(arguments: [0, 63] as [CGFloat]) func itNeverTouchesTheBackButton(lead: CGFloat) {
    for size in sizes {
      let glide = TitleGlide(way: 54, back: true, size: size, small: 18, lead: lead)
      for step in 0...108 {
        let spot = glide.at(CGFloat(step) / 2)
        // The name's upper left corner, from the middle of the round button.
        let x = spot.x - (16 + lead + 22)
        let y = max(0, 54 + spot.y - glide.half * spot.scale)
        #expect(x > 0 && (x * x + y * y).squareRoot() > 24 || y > 24, "\(size) at \(step)")
      }
    }
  }

  @Test func itNeverTouchesTheOtherButtons() {
    for size in sizes {
      for page in [320, 375, 402, 440, 834] as [CGFloat] {
        for tools in [56, 100, 144, 188, 232] as [CGFloat] {
          for back in [true, false] {
            let glide = TitleGlide(way: 54, back: back, size: size, small: 18)
            let width = min(glide.room(in: page, tools: tools), page - 32)
            var last: CGFloat = 1
            for step in 0...540 {
              let spot = glide.at(CGFloat(step) / 10, width: width, in: page, tools: tools)
              #expect(step > 0 || spot.scale == 1, "\(size) \(page) \(tools): small at the start")
              #expect(spot.scale <= last && spot.scale > last - 0.02, "it jumps at \(step)")
              last = spot.scale
              let y = 54 + spot.y - glide.half * spot.scale
              guard let edge = TitleGlide.edge(above: y) else { continue }
              #expect(spot.x + width * spot.scale < page - 16 - tools + edge, "\(page) \(tools)")
            }
            #expect(abs(last - glide.small) < 0.001)
          }
        }
      }
    }
  }

  @Test func itsRoomInTheBar() {
    let list = TitleGlide(way: 54, back: true, size: 34, small: 18)
    #expect(list.room(in: 402, tools: 100) > 370)
    // The calendar's five buttons leave enough for "September 2026".
    let month = TitleGlide(way: 54, back: false, size: 34, small: 18)
    #expect(month.room(in: 402, tools: 232) > 240)
    #expect(month.room(in: 100, tools: 232) == 0)
  }

  @Test func inFullItsGoneBeforeTheButtons() {
    let glide = TitleGlide(way: 54, back: true, size: 34, small: 18)
    #expect(glide.inFull(0) == (1, 0))
    #expect(glide.inFull(-40) == (1, 0))
    #expect(glide.inFull(54) == (0, 1))
    let both = (0...540).filter {
      let (long, short) = glide.inFull(CGFloat($0) / 10)
      return long > 0 && short > 0
    }
    #expect(both.count < 50, "its end stands there twice for \(both.count / 10) pt")
    for step in 0...108 {
      let y = CGFloat(step) / 2
      let (long, short) = glide.inFull(y)
      #expect(long == 1 || short == 1, "both are pale")
      let spot = glide.at(y)
      #expect(long == 0 || 54 + spot.y - glide.half * spot.scale > 22, "it's beside them at \(y)")
    }
  }
}
