import Foundation
import Testing

@testable import EnsydoKit

/// The picture editor's model: the cases of the web's `image-edit.test.ts` and Android's.
// @feature:attachments.edit-picture
struct PictureDocTests {
  private func same(_ x: Double, _ y: Double, _ p: Pt, _ at: SourceLocation = #_sourceLocation) {
    #expect(abs(p.x - x) < 1e-9 && abs(p.y - y) < 1e-9, "\(p)", sourceLocation: at)
  }

  @Test func turnsAQuarterCounterClockwise() {
    let one = Turned(1, 400, 300)
    #expect((one.w, one.h) == (300, 400))
    // The top left corner goes to the bottom left.
    same(0, 400, one.matrix.at(Pt(0, 0)))
    same(0, 0, one.matrix.at(Pt(400, 0)))
    same(300, 0, one.matrix.at(Pt(400, 300)))
    same(33, 44, Turned(4, 400, 300).matrix.at(Pt(33, 44)))
    same(400, 300, Turned(2, 400, 300).matrix.at(Pt(0, 0)))
  }

  @Test func multipliesTheRightOneFirst() {
    let scale = Affine(scale: 2)
    let move = Affine(1, 0, 0, 1, 10, 0)
    same(22, 2, (scale * move).at(Pt(1, 1)))
    same(12, 2, (move * scale).at(Pt(1, 1)))
    let m = scale * move * Turned(1, 400, 300).matrix
    same(33, 44, m.inverse.at(m.at(Pt(33, 44))))
    #expect(abs(m.scale - 2) < 1e-9)
  }

  @Test func turnsTheCropWithThePicture() {
    var doc = PictureDoc(400, 300)
    doc.crop = PictureArea(10, 20, 100, 50)
    let turned = doc.rotated(400, 300)
    #expect(turned.turns == 1)
    #expect(turned.crop == PictureArea(20, 290, 50, 100))
    same(20, 290, Turned(1, 400, 300).matrix.at(Pt(110, 20)))
    #expect((1...4).reduce(doc) { was, _ in was.rotated(400, 300) } == doc)
  }

  @Test func fitsAnAspectIntoTheCrop() {
    let all = PictureArea(0, 0, 400, 300)
    #expect(all.with(aspect: 1) == PictureArea(50, 0, 300, 300))
    #expect(all.with(aspect: 16.0 / 9) == PictureArea(0, 37.5, 400, 225))
    #expect(all.isFull(400, 300))
    #expect(!PictureArea(50, 0, 300, 300).isFull(400, 300))
  }

  @Test func grabsCornersSidesOrTheMiddle() {
    let r = PictureArea(100, 100, 200, 200)
    func grip(_ x: Double, _ y: Double, locked: Bool = false) -> CropGrip? {
      CropGrip(r, at: Pt(x, y), locked: locked, reach: 28)
    }
    #expect(grip(102, 98) == CropGrip(left: true, top: true))
    #expect(grip(298, 302) == CropGrip(right: true, bottom: true))
    #expect(grip(200, 101) == CropGrip(top: true))
    #expect(grip(200, 101, locked: true) == .move)
    #expect(grip(200, 200) == .move)
    #expect(grip(10, 10) == nil)
  }

  @Test func dragsTheCropInsideThePicture() {
    let all = PictureArea(0, 0, 400, 300)
    func drag(
      _ from: PictureArea, _ grip: CropGrip, _ x: Double, _ y: Double, _ aspect: Double? = nil
    ) -> PictureArea {
      from.dragged(grip, by: Pt(x, y), in: 400, 300, least: 10, aspect: aspect)
    }
    #expect(drag(all, .move, 50, 50) == all)
    #expect(drag(all, CropGrip(left: true), 100, 0) == PictureArea(100, 0, 300, 300))
    #expect(drag(all, CropGrip(left: true), 395, 0).w == 10)
    let small = PictureArea(100, 100, 100, 100)
    #expect(drag(small, .move, 500, -500) == PictureArea(300, 0, 100, 100))
    // Square: both sides grow, stopped by the bottom.
    let grown = drag(small, CropGrip(right: true, bottom: true), 300, 0, 1)
    #expect(grown == PictureArea(100, 100, 200, 200))
    // From the top left, the bottom right corner stays.
    #expect(drag(small, CropGrip(left: true, top: true), -50, -10, 1) == PictureArea(50, 50, 150, 150))
  }

  @Test func aTapIsAPenDotAndNothingElse() {
    func mark(_ tool: DrawTool, _ at: Pt...) -> PictureMark { PictureMark(tool, color: 0, size: 5, at) }
    #expect(mark(.box, Pt(0, 0), Pt(3, 3)).isTiny)
    #expect(!mark(.box, Pt(0, 0), Pt(30, 3)).isTiny)
    #expect(!mark(.pen, Pt(0, 0)).isTiny)
  }

  @Test func pngAndJpegStayTheRestTurnsJpeg() {
    #expect(PictureFormat.editable("image/png"))
    #expect(PictureFormat.editable("image/heic"))
    #expect(PictureFormat(of: "image/heic", "IMG_1.HEIC").name == "IMG_1.jpg")
    #expect(!PictureFormat.editable("image/gif"))
    func saved(_ type: String, _ name: String) -> [String] {
      let format = PictureFormat(of: type, name)
      return [format.type, format.name]
    }
    #expect(saved("image/png", "shot.png") == ["image/png", "shot.png"])
    #expect(saved("image/jpeg", "a.jpeg") == ["image/jpeg", "a.jpeg"])
    #expect(saved("image/webp", "pic.webp") == ["image/jpeg", "pic.jpg"])
    #expect(saved("image/webp", ".webp") == ["image/jpeg", "picture.jpg"])
    #expect(PictureFormat.size(PictureArea(0, 0, 8000, 6000)) == (4096, 3072, 0.512))
    #expect(PictureFormat.size(PictureArea(3, 4, 100.4, 50.6)) == (100, 51, 1))
  }
}

/// Its fingers, tools and history: a 400×300 picture on a 424×324 canvas, so it shows 1:1, 12 in.
// @feature:attachments.edit-picture
@MainActor
struct PictureEditTests {
  let edit: PictureEdit

  init() {
    edit = PictureEdit(400, 300)
    edit.canvas(424, 324)
  }

  private func stroke(_ at: Pt...) {
    edit.down(1, at[0])
    for p in at.dropFirst() { edit.move(1, p) }
    edit.up(1)
  }

  @Test func aFingerDrawsOnlyOnceAToolIsPicked() throws {
    stroke(Pt(50, 50), Pt(100, 100))
    #expect(!edit.changed)
    edit.draw(.arrow)
    stroke(Pt(52, 62), Pt(80, 90), Pt(112, 112))
    #expect(edit.doc.marks.count == 1)
    let mark = try #require(edit.doc.marks.first)
    #expect(mark.tool == .arrow)
    // In the picture's pixels, its two ends.
    #expect(mark.points == [Pt(40, 50), Pt(100, 100)])
    #expect(edit.live == nil)
  }

  @Test func aTapWithTheBoxLeavesNothing() {
    edit.draw(.box)
    stroke(Pt(50, 50), Pt(52, 52))
    #expect(!edit.changed)
    #expect(!edit.canUndo)
  }

  @Test func undoAndRedoStepThroughAndANewMarkEndsTheRedo() {
    edit.draw(.pen)
    stroke(Pt(50, 50), Pt(90, 90))
    stroke(Pt(150, 50), Pt(190, 90))
    let both = edit.doc
    edit.undo()
    #expect(edit.doc.marks.count == 1)
    edit.redo()
    #expect(edit.doc == both)
    edit.undo()
    edit.undo()
    #expect(!edit.changed)
    edit.redo()
    #expect(edit.doc.marks == Array(both.marks.prefix(1)))
    edit.undo()
    stroke(Pt(20, 20), Pt(60, 60))
    #expect(!edit.canRedo)
    #expect(edit.doc.marks.count == 1)
  }

  // @feature:attachments.edit-picture-pinch
  @Test func theSecondFingerMakesItAPinchNotAStroke() {
    edit.draw(.pen)
    edit.down(1, Pt(162, 162))
    edit.move(1, Pt(182, 162))
    edit.down(2, Pt(242, 162))
    #expect(edit.live == nil)
    let before = edit.toScreen
    let under = before.inverse.at(Pt(212, 162))
    edit.move(1, Pt(152, 162))
    edit.move(2, Pt(272, 162))
    #expect(abs(edit.toScreen.scale / before.scale - 2) < 1e-9)
    // What was between the fingers still is.
    #expect((edit.toScreen.inverse.at(Pt(212, 162)) - under).length < 1e-6)
    // The finger that's left draws nothing until it lifts.
    edit.up(2)
    edit.move(1, Pt(50, 50))
    edit.up(1)
    #expect(!edit.changed)
    stroke(Pt(100, 100), Pt(140, 140))
    #expect(edit.doc.marks.count == 1)
  }

  // @feature:attachments.edit-picture-pinch
  @Test func aPinchNeverGoesSmallerThanTheWholePicture() {
    edit.draw(.pen)
    let before = edit.toScreen
    edit.down(1, Pt(50, 50))
    edit.down(2, Pt(350, 250))
    edit.move(2, Pt(100, 100))
    #expect(edit.toScreen == before)
  }

  private func pinch(_ from: (Double, Double), _ to: (Double, Double)) {
    edit.down(1, Pt(from.0, 162))
    edit.down(2, Pt(from.1, 162))
    edit.move(1, Pt(to.0, 162))
    edit.move(2, Pt(to.1, 162))
    edit.up(2)
    edit.up(1)
  }

  @Test func aLineIsAsWideInThePictureAsItLooksZoomed() {
    edit.draw(.pen)
    pinch((162, 262), (112, 312))
    stroke(Pt(100, 100), Pt(140, 140))
    #expect(edit.doc.marks.map(\.size) == [Double(PictureEdit.sizes[1]) / 2])
  }

  @Test func zoomingInDoesntMakeTheBlursSquaresSmaller() {
    edit.draw(.blur)
    stroke(Pt(100, 100), Pt(140, 140))
    pinch((162, 262), (12, 412))
    stroke(Pt(100, 100), Pt(140, 140))
    let sizes = edit.doc.marks.map(\.size)
    #expect(sizes.count == 2 && sizes[0] == sizes[1])
  }

  @Test func draggingTheCropIsOneStepAndASecondFingerTakesItBack() {
    edit.canvas(456, 356)
    edit.crop()
    // Cropping leaves room around: 28.
    stroke(Pt(28, 28), Pt(60, 50), Pt(128, 78))
    #expect(edit.doc.crop == PictureArea(100, 50, 300, 250))
    edit.undo()
    #expect(!edit.changed)
    edit.down(1, Pt(28, 28))
    edit.move(1, Pt(128, 78))
    edit.down(2, Pt(200, 200))
    #expect(!edit.changed)
    #expect(!edit.cropping)
    edit.move(1, Pt(200, 200))
    edit.up(2)
    edit.move(1, Pt(210, 210))
    edit.up(1)
    #expect(!edit.changed)
  }

  @Test func aTouchTakenAwayLeavesNothing() {
    edit.canvas(456, 356)
    edit.crop()
    edit.down(1, Pt(28, 28))
    edit.move(1, Pt(128, 78))
    edit.cancelled()
    #expect(!edit.changed)
    edit.draw(.pen)
    edit.down(1, Pt(28, 28))
    edit.cancelled()
    #expect(edit.live == nil)
    #expect(!edit.changed)
  }

  @Test func rotateTurnsTheLockedAspectAndResetTakesBoth() throws {
    edit.crop()
    edit.lock(4.0 / 3)
    // The picture is 4:3 already: nothing to undo.
    #expect(!edit.canUndo)
    edit.lock(16.0 / 9)
    edit.rotate()
    #expect(abs(try #require(edit.aspect) - 9.0 / 16) < 1e-9)
    #expect(abs(edit.doc.crop.w / edit.doc.crop.h - 9.0 / 16) < 1e-9)
    #expect(edit.cropped)
    edit.resetCrop()
    #expect(edit.aspect == nil)
    #expect(!edit.cropped)
    #expect(!edit.changed)
    #expect(edit.canUndo)
  }
}
