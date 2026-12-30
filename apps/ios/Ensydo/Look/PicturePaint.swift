import EnsydoKit
import ImageIO
import UIKit
import UniformTypeIdentifiers

/// A picture read upright, and the size it really has, which the marks and the crop are in.
nonisolated struct PictureSource: @unchecked Sendable {
  let image: CGImage
  let width: Int
  let height: Int

  /// At most `side` pixels long; nil: iOS can't read it, or it claims a huge size.
  init?(_ file: URL, side: Double? = nil) {
    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
      let facts = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let w = facts[kCGImagePropertyPixelWidth] as? Int, let h = facts[kCGImagePropertyPixelHeight] as? Int,
      w > 0, h > 0, let image = Everyday.picture(source, side: side ?? Double(max(w, h)))
    else { return nil }
    self.image = image
    // Taken with the phone on its side.
    let across = (facts[kCGImagePropertyOrientation] as? Int ?? 1) > 4
    (width, height) = across ? (h, w) : (w, h)
  }

  /// See-through somewhere, as far as its format says.
  var seeThrough: Bool {
    switch image.alphaInfo {
    case .none, .noneSkipFirst, .noneSkipLast: false
    default: true
    }
  }

  /// What's drawn from it: a phone's photo keeps its wider colours.
  var space: CGColorSpace {
    if let its = image.colorSpace, its.name == CGColorSpace.displayP3 { return its }
    return CGColorSpace(name: CGColorSpace.sRGB)!
  }
}

/// The marks on a picture: their shapes, in its pixels, and the picture as it's saved.
// @feature:attachments.edit-picture
nonisolated final class PicturePaint {
  /// A blur: its squares, a pixel each, and where they go.
  struct Squares {
    let image: CGImage
    let at: CGRect
  }

  let source: PictureSource
  /// The squares of those that are kept: what's under a mark is what came before it.
  private var known: [(mark: PictureMark, squares: Squares?)] = []
  /// There was no memory for a blur's squares: what it was put over still shows.
  private var unhidden = false

  init(_ source: PictureSource) { self.source = source }

  private var whole: CGRect { CGRect(x: 0, y: 0, width: source.width, height: source.height) }

  // MARK: Shapes

  static func color(_ mark: PictureMark) -> CGColor {
    func part(_ shift: Int) -> CGFloat { CGFloat(mark.color >> shift & 0xFF) / 255 }
    return CGColor(srgbRed: part(16), green: part(8), blue: part(0), alpha: 1)
  }

  static func area(_ mark: PictureMark) -> CGRect {
    CGRect(
      x: min(mark.from.x, mark.to.x), y: min(mark.from.y, mark.to.y),
      width: abs(mark.to.x - mark.from.x), height: abs(mark.to.y - mark.from.y))
  }

  private static func point(_ p: Pt) -> CGPoint { CGPoint(x: p.x, y: p.y) }

  /// Its line.
  static func line(_ mark: PictureMark) -> CGPath {
    let path = CGMutablePath()
    switch mark.tool {
    case .pen:
      let p = mark.points
      path.move(to: point(p[0]))
      // A tap is a dot.
      if p.count < 3 { path.addLine(to: CGPoint(x: mark.to.x + 0.01, y: mark.to.y)) }
      for i in p.indices.dropFirst().dropLast() {
        let next = p[i + 1]
        path.addQuadCurve(
          to: CGPoint(x: (p[i].x + next.x) / 2, y: (p[i].y + next.y) / 2), control: point(p[i]))
      }
      if p.count >= 3 { path.addLine(to: point(mark.to)) }
    case .box: path.addRect(area(mark))
    case .arrow:
      guard let (length, angle) = head(mark) else { break }
      path.move(to: point(mark.from))
      path.addLine(
        to: CGPoint(
          x: mark.to.x - cos(angle) * length * 0.8, y: mark.to.y - sin(angle) * length * 0.8))
    case .blur: break
    }
    return path
  }

  /// An arrow's head: filled, and drawn round as its line is.
  static func tip(_ mark: PictureMark) -> CGPath? {
    guard mark.tool == .arrow, let (length, angle) = head(mark) else { return nil }
    let path = CGMutablePath()
    path.move(to: point(mark.to))
    for side in [1.0, -1.0] {
      let to = angle + .pi - side * 0.45
      path.addLine(to: CGPoint(x: mark.to.x + cos(to) * length, y: mark.to.y + sin(to) * length))
    }
    path.closeSubpath()
    return path
  }

  private static func head(_ mark: PictureMark) -> (length: Double, angle: Double)? {
    let way = mark.to - mark.from
    guard way.length >= 1 else { return nil }
    return (min(way.length * 0.6, mark.size * 4 + 8), atan2(way.y, way.x))
  }

  // MARK: Blurs

  /// The squares of the blur at `i`; asked in the order of the marks.
  func squares(_ i: Int, of marks: [PictureMark]) -> Squares? {
    if i < known.count {
      if known[i].mark == marks[i] { return known[i].squares }
      known.removeSubrange(i...)
    }
    let made = marks[i].tool == .blur ? squares(marks[i], over: Array(marks[..<i])) : nil
    known.append((marks[i], made))
    return made
  }

  /// What's under the box in big squares (a real blur can be undone by software), each the average
  /// of its pixels, so thin text turns into grey squares and doesn't vanish. Nil off the picture.
  func squares(_ mark: PictureMark, over marks: [PictureMark]) -> Squares? {
    let at = Self.area(mark).intersection(whole)
    guard !at.isNull, at.width >= 2, at.height >= 2 else { return nil }
    let cell = max(8, mark.size)
    let columns = max(1, Int((at.width / cell).rounded()))
    let rows = max(1, Int((at.height / cell).rounded()))
    // Of a square's pixels, across.
    var per = 16
    while per > 2, columns * per * rows * per > 400_000 { per /= 2 }
    guard let fine = context(columns * per, rows * per), let coarse = context(columns, rows)
    else { return lost() }
    let (sx, sy) = (Double(columns * per) / at.width, Double(rows * per) / at.height)
    draw(marks, in: fine, Affine(sx, 0, 0, sy, -at.minX * sx, -at.minY * sy))
    guard let from = fine.data?.assumingMemoryBound(to: UInt8.self),
      let to = coarse.data?.assumingMemoryBound(to: UInt8.self)
    else { return lost() }
    for row in 0..<rows {
      for column in 0..<columns {
        var sum = (0, 0, 0, 0)
        for y in 0..<per {
          var at = from + (row * per + y) * fine.bytesPerRow + column * per * 4
          for _ in 0..<per {
            sum.0 += Int(at[0])
            sum.1 += Int(at[1])
            sum.2 += Int(at[2])
            sum.3 += Int(at[3])
            at += 4
          }
        }
        let out = to + row * coarse.bytesPerRow + column * 4
        out[0] = UInt8(sum.0 / (per * per))
        out[1] = UInt8(sum.1 / (per * per))
        out[2] = UInt8(sum.2 / (per * per))
        out[3] = UInt8(sum.3 / (per * per))
      }
    }
    guard let image = coarse.makeImage() else { return lost() }
    return Squares(image: image, at: at)
  }

  private func lost() -> Squares? {
    unhidden = true
    return nil
  }

  // MARK: Pixels

  /// Pixels to draw on, from the top left as the picture's are.
  private func context(_ width: Int, _ height: Int, seeThrough: Bool = true) -> CGContext? {
    let alpha: CGImageAlphaInfo = seeThrough ? .premultipliedLast : .noneSkipLast
    let made = CGContext(
      data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
      space: source.space, bitmapInfo: alpha.rawValue)
    made?.translateBy(x: 0, y: CGFloat(height))
    made?.scaleBy(x: 1, y: -1)
    return made
  }

  private func put(_ image: CGImage, _ at: CGRect, in on: CGContext) {
    on.saveGState()
    on.translateBy(x: at.minX, y: at.maxY)
    on.scaleBy(x: 1, y: -1)
    on.draw(image, in: CGRect(origin: .zero, size: at.size))
    on.restoreGState()
  }

  /// The picture with `marks`; `matrix` takes its pixels to those of `on`.
  private func draw(_ marks: [PictureMark], in on: CGContext, _ matrix: Affine) {
    on.saveGState()
    defer { on.restoreGState() }
    on.concatenate(
      CGAffineTransform(
        a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d, tx: matrix.e, ty: matrix.f))
    // See-through squares take the place of the picture's pixels, not of what's behind it.
    let own = source.seeThrough && marks.contains { $0.tool == .blur }
    if own { on.beginTransparencyLayer(auxiliaryInfo: nil) }
    defer { if own { on.endTransparencyLayer() } }
    on.interpolationQuality = .high
    put(source.image, whole, in: on)
    on.setLineCap(.round)
    on.setLineJoin(.round)
    for (i, mark) in marks.enumerated() {
      if mark.tool == .blur {
        guard let its = squares(i, of: marks) else { continue }
        on.saveGState()
        on.interpolationQuality = .none
        on.setShouldAntialias(false)
        // Blending would leave a see-through picture's text readable.
        on.setBlendMode(.copy)
        put(its.image, its.at, in: on)
        on.restoreGState()
        continue
      }
      _ = squares(i, of: marks)
      on.setStrokeColor(Self.color(mark))
      on.setFillColor(Self.color(mark))
      on.setLineWidth(mark.size)
      on.addPath(Self.line(mark))
      on.strokePath()
      if let tip = Self.tip(mark) {
        on.addPath(tip)
        on.drawPath(using: .fillStroke)
      }
    }
  }

  /// Writes the picture in `file` as `doc` has it, of `type`. It says nothing of where or when it
  /// was taken any more.
  static func save(_ file: URL, _ doc: PictureDoc, as type: String, to out: URL) throws {
    try autoreleasepool {
      let size = PictureFormat.size(doc.crop)
      guard let whole = PictureSource(file, side: 1) else {
        // Readable, and iOS finds no picture in it. All else may only be so now, short of memory.
        let data = try Data(contentsOf: file, options: .mappedIfSafe)
        if let its = CGImageSourceCreateWithData(data as CFData, nil), CGImageSourceGetType(its) == nil {
          throw NotAPicture()
        }
        throw CocoaError(.fileReadUnknown)
      }
      // No more of its pixels than are written.
      let side = (Double(max(whole.width, whole.height)) * size.scale).rounded(.up)
      let png = type == "image/png"
      guard let source = PictureSource(file, side: side),
        let on = PicturePaint(source).painted(doc, size, seeThrough: png),
        let to = CGImageDestinationCreateWithURL(
          out as CFURL, (png ? UTType.png : .jpeg).identifier as CFString, 1, nil)
      else { throw CocoaError(.fileWriteUnknown) }
      CGImageDestinationAddImage(
        to, on, [kCGImageDestinationLossyCompressionQuality: 0.92] as CFDictionary)
      guard CGImageDestinationFinalize(to) else { throw CocoaError(.fileWriteUnknown) }
    }
  }

  private func painted(
    _ doc: PictureDoc, _ size: (width: Int, height: Int, scale: Double), seeThrough: Bool
  ) -> CGImage? {
    guard let on = context(size.width, size.height, seeThrough: seeThrough) else { return nil }
    if !seeThrough {
      // A JPEG has no transparency: what's see-through turns white, not black.
      on.setFillColor(CGColor(gray: 1, alpha: 1))
      on.fill(CGRect(x: 0, y: 0, width: size.width, height: size.height))
    }
    let (s, crop) = (size.scale, doc.crop)
    draw(
      doc.marks, in: on,
      Affine(scale: s, -crop.x * s, -crop.y * s) * Turned(doc.turns, source.width, source.height).matrix)
    // Better no picture than one that shows what was to be hidden.
    return unhidden ? nil : on.makeImage()
  }
}
