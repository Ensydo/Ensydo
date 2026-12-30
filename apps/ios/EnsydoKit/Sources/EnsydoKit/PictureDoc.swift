import Foundation

// The picture editor's model, the web's `lib/image-edit.ts`: an edit is a list of marks on the
// original picture's pixels, quarter turns and a crop, kept apart from the picture and only applied
// at full size when it's saved. So a big photo is never held as a big canvas, and undo is a step back
// in a list of `PictureDoc`s.

public struct Pt: Hashable, Sendable, Codable {
  public var x: Double
  public var y: Double
  public init(_ x: Double, _ y: Double) { (self.x, self.y) = (x, y) }
  public static func + (a: Pt, b: Pt) -> Pt { Pt(a.x + b.x, a.y + b.y) }
  public static func - (a: Pt, b: Pt) -> Pt { Pt(a.x - b.x, a.y - b.y) }
  public var length: Double { (x * x + y * y).squareRoot() }
}

public enum DrawTool: String, Hashable, Sendable, CaseIterable, Codable { case pen, arrow, box, blur }

/// A mark, in the original picture's pixels; `size` is its line's width there, or a blur's square.
public struct PictureMark: Hashable, Sendable, Codable {
  public let tool: DrawTool
  /// 0xRRGGBB.
  public let color: Int
  public let size: Double
  public let points: [Pt]

  public init(_ tool: DrawTool, color: Int, size: Double, _ points: [Pt]) {
    precondition(!points.isEmpty)
    (self.tool, self.color, self.size, self.points) = (tool, color, size, points)
  }

  public init(from decoder: any Decoder) throws {
    let all = try decoder.container(keyedBy: CodingKeys.self)
    points = try all.decode([Pt].self, forKey: .points)
    guard !points.isEmpty else {
      throw DecodingError.dataCorruptedError(forKey: .points, in: all, debugDescription: "none")
    }
    tool = try all.decode(DrawTool.self, forKey: .tool)
    color = try all.decode(Int.self, forKey: .color)
    size = try all.decode(Double.self, forKey: .size)
  }

  public var from: Pt { points[0] }
  public var to: Pt { points[points.count - 1] }

  /// A tap with the arrow or box: too small to mean anything.
  var isTiny: Bool { (tool == .arrow || tool == .box) && (to - from).length < size * 2 }
}

public struct PictureArea: Hashable, Sendable, Codable {
  public var x: Double
  public var y: Double
  public var w: Double
  public var h: Double
  public init(_ x: Double, _ y: Double, _ w: Double, _ h: Double) {
    (self.x, self.y, self.w, self.h) = (x, y, w, h)
  }

  /// The biggest one of `aspect` (width / height) in this one, centred in it.
  func with(aspect: Double) -> PictureArea {
    let nw = min(w, h * aspect)
    let nh = nw / aspect
    return PictureArea(x + (w - nw) / 2, y + (h - nh) / 2, nw, nh)
  }

  func isFull(_ width: Double, _ height: Double) -> Bool {
    x.rounded() == 0 && y.rounded() == 0 && w.rounded() == width.rounded() && h.rounded() == height.rounded()
  }

  /// This crop dragged by `by` (picture pixels) at `grip`, kept in the `width`×`height` picture, at
  /// least `least` on a side, and at `aspect` (from the opposite corner) when that's locked.
  func dragged(
    _ grip: CropGrip, by: Pt, in width: Double, _ height: Double, least: Double, aspect: Double?
  ) -> PictureArea {
    if grip == .move {
      return PictureArea(min(width - w, max(0, x + by.x)), min(height - h, max(0, y + by.y)), w, h)
    }
    var (l, t, r, b) = (x, y, x + w, y + h)
    if grip.left { l = min(r - least, max(0, l + by.x)) }
    if grip.right { r = max(l + least, min(width, r + by.x)) }
    if grip.top { t = min(b - least, max(0, t + by.y)) }
    if grip.bottom { b = max(t + least, min(height, b + by.y)) }
    // One smaller than `least` already (a tiny picture) never grows out of it.
    (l, t, r, b) = (max(0, l), max(0, t), min(width, r), min(height, b))
    if let aspect {
      // As big as the finger asks and the picture allows.
      let ax = grip.left ? x + w : x
      let ay = grip.top ? y + h : y
      let most = min(grip.left ? ax : width - ax, (grip.top ? ay : height - ay) * aspect)
      let nw = min(max(r - l, (b - t) * aspect), most)
      let nh = nw / aspect
      l = grip.left ? ax - nw : ax
      t = grip.top ? ay - nh : ay
      (r, b) = (l + nw, t + nh)
    }
    return PictureArea(l, t, r - l, b - t)
  }
}

/// Quarter `turns` counter-clockwise, the `crop` (in the turned picture's pixels) and the `marks`.
public struct PictureDoc: Hashable, Sendable, Codable {
  public var turns = 0
  public var crop: PictureArea
  public var marks: [PictureMark] = []

  public init(_ width: Int, _ height: Int) { crop = PictureArea(0, 0, Double(width), Double(height)) }

  /// Turned a quarter counter-clockwise, its crop with it; the picture is `width`×`height`.
  func rotated(_ width: Int, _ height: Int) -> PictureDoc {
    var doc = self
    let w = Turned(turns, width, height).w
    doc.turns = (turns + 1) % 4
    doc.crop = PictureArea(crop.y, w - crop.x - crop.w, crop.h, crop.w)
    return doc
  }
}

/// A 2D matrix: x' = ax + cy + e, y' = bx + dy + f.
public struct Affine: Hashable, Sendable {
  public var (a, b, c, d) = (1.0, 0.0, 0.0, 1.0)
  public var (e, f) = (0.0, 0.0)

  public init(_ a: Double, _ b: Double, _ c: Double, _ d: Double, _ e: Double, _ f: Double) {
    (self.a, self.b, self.c, self.d, self.e, self.f) = (a, b, c, d, e, f)
  }
  public init(scale s: Double, _ e: Double = 0, _ f: Double = 0) { self.init(s, 0, 0, s, e, f) }

  /// `m` after `n`: a point goes through `n` first.
  public static func * (m: Affine, n: Affine) -> Affine {
    Affine(
      m.a * n.a + m.c * n.b, m.b * n.a + m.d * n.b,
      m.a * n.c + m.c * n.d, m.b * n.c + m.d * n.d,
      m.a * n.e + m.c * n.f + m.e, m.b * n.e + m.d * n.f + m.f)
  }

  public func at(_ p: Pt) -> Pt { Pt(a * p.x + c * p.y + e, b * p.x + d * p.y + f) }

  public var inverse: Affine {
    let det = a * d - b * c
    return Affine(d / det, -b / det, -c / det, a / det, (c * f - d * e) / det, (b * e - a * f) / det)
  }

  /// How much it scales lengths: the editor only turns by quarters and scales evenly.
  public var scale: Double { Pt(a, b).length }
}

/// The original's pixels to the turned picture's, and that one's size.
public struct Turned: Hashable, Sendable {
  public private(set) var matrix = Affine(scale: 1)
  public private(set) var w: Double
  public private(set) var h: Double

  public init(_ turns: Int, _ width: Int, _ height: Int) {
    (w, h) = (Double(width), Double(height))
    for _ in 0..<(turns % 4) {
      // A quarter counter-clockwise: (x, y) to (y, w - x).
      matrix = Affine(0, -1, 1, 0, 0, w) * matrix
      (w, h) = (h, w)
    }
  }
}

/// How a crop is grabbed: at its sides (a corner is two), or as a whole.
struct CropGrip: Hashable, Sendable {
  var (left, top) = (false, false)
  var (right, bottom) = (false, false)
  static let move = CropGrip()

  init(left: Bool = false, top: Bool = false, right: Bool = false, bottom: Bool = false) {
    (self.left, self.top, self.right, self.bottom) = (left, top, right, bottom)
  }

  /// What a finger at `p` grabs of the crop `r`, both on screen, `reach` around its lines.
  init?(_ r: PictureArea, at p: Pt, locked: Bool, reach: Double) {
    guard p.x > r.x - reach, p.x < r.x + r.w + reach, p.y > r.y - reach, p.y < r.y + r.h + reach
    else { return nil }
    func near(_ a: Double, _ b: Double) -> Bool { abs(a - b) <= reach }
    left = near(p.x, r.x)
    top = near(p.y, r.y)
    right = !left && near(p.x, r.x + r.w)
    bottom = !top && near(p.y, r.y + r.h)
    let corner = (left || right) && (top || bottom)
    // A locked aspect resizes from the corners only.
    if corner || (self != .move && !locked) { return }
    guard p.x > r.x, p.x < r.x + r.w, p.y > r.y, p.y < r.y + r.h else { return nil }
    self = .move
  }
}

/// What an edited picture is saved as.
public struct PictureFormat: Hashable, Sendable {
  public let type: String
  public let name: String

  /// The saved picture's long side at most, in pixels.
  static let longest = 4096.0

  /// What can be edited: HEIC too, which the web and Android can't read but every iPhone's camera
  /// writes. A GIF would lose its motion.
  public static func editable(_ type: String) -> Bool {
    ["image/jpeg", "image/png", "image/webp", "image/heic"].contains(type)
  }

  /// A PNG stays one (screenshots: sharp text), the rest becomes a JPEG, its name's ending with it.
  public init(of type: String, _ name: String) {
    guard type != "image/png", type != "image/jpeg" else {
      (self.type, self.name) = (type, name)
      return
    }
    var base = name
    if let dot = name.lastIndex(of: "."), !name[dot...].contains("/"), name[dot...].count > 1 {
      base = String(name[..<dot])
    }
    self.type = "image/jpeg"
    self.name = (base.isEmpty ? "picture" : base) + ".jpg"
  }

  /// The saved picture's size for a crop, and its scale.
  public static func size(_ crop: PictureArea) -> (width: Int, height: Int, scale: Double) {
    let scale = min(1, longest / max(crop.w, crop.h))
    return (max(1, Int((crop.w * scale).rounded())), max(1, Int((crop.h * scale).rounded())), scale)
  }
}
