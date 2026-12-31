// The screenshot feedback takes itself, without the user's own text (Android's ViewShot.kt). Nothing
// has to be marked as private: whatever has any detail in it is grey, and only what was read as one
// of the app's own texts is shown again. A text that couldn't be read stays grey.
// @feature:feedback.screenshot-take

public enum Greying {
  /// A part of a picture, in its pixels, from the top left.
  public struct Part: Hashable, Sendable {
    public var x, y, width, height: Int

    public init(x: Int, y: Int, width: Int, height: Int) {
      (self.x, self.y, self.width, self.height) = (x, y, width, height)
    }

    fileprivate func contains(_ px: Int, _ py: Int) -> Bool {
      px >= x && py >= y && px < x + width && py < y + height
    }
  }

  /// The side of what's grey or not as a whole, in points: about a letter's.
  static let cell = 8
  /// How far apart, in cells, two grey pieces of a line are one: more than a space between words.
  static let gap = 3
  /// How tall a piece is one box, in cells. Taller ones (several lines) keep their shape.
  /// A page's name is five.
  static let line = 9
  /// The least difference inside a cell that is something to see. A card on the page's colour is
  /// less, the faintest text more.
  static let detail = 24
  static let grey: UInt8 = 0x9A

  /// The app's texts that can be shown: none that is, or is part of, one of the user's `words`. A
  /// list they called "Travel" is theirs, though the app has the same word; nor does it help to have
  /// written it `**Travel**` or `🏠Travel`, which can look the same. Nil: they aren't known, so it
  /// could be any.
  public static func own(_ texts: some Sequence<String>, without words: Set<String>?) -> Set<String> {
    guard let words else { return [] }
    var theirs: Set<Substring> = []
    var wanted: Set<Int> = []
    // As many words in a row as the app's texts have, and no more.
    let texts = texts.map(trimmed).filter { !$0.isEmpty }
    let split = texts.map(parts)
    for parts in split { wanted.insert(parts.count) }
    for text in words {
      let parts = parts(text)
      for count in wanted where count > 0 && count <= parts.count {
        for at in 0...(parts.count - count) {
          theirs.insert(parts[at..<at + count].joined(separator: " ")[...])
        }
      }
    }
    return Set(zip(texts, split).filter { !theirs.contains($1.joined(separator: " ")[...]) }.map(\.0))
  }

  /// Whether a line read in the picture is as a whole one of the app's.
  public static func isOwn(_ line: String, _ own: Set<String>) -> Bool { own.contains(trimmed(line)) }

  private static func parts(_ text: String) -> [Substring] {
    text.split { !$0.isLetter && !$0.isNumber }
  }

  private static func trimmed(_ text: String) -> String {
    text.split(whereSeparator: \.isWhitespace).joined(separator: " ")
  }

  /// Greys a picture out: four bytes a pixel, the alpha last, `row` bytes a line, `scale` pixels a
  /// point. `keep`: where the app's own texts are.
  public static func apply(
    _ pixels: inout [UInt8], width: Int, height: Int, row: Int, scale: Int, keep: [Part]
  ) {
    guard width > 0, height > 0, row >= width * 4, pixels.count >= row * height else { return }
    let side = cell * max(1, scale)
    let across = (width + side - 1) / side
    let down = (height + side - 1) / side
    // A letter's soft edge reaches a little out of where it was read.
    let edge = max(1, scale) * 2
    let kept = keep.map {
      Part(x: $0.x - edge, y: $0.y - edge, width: $0.width + 2 * edge, height: $0.height + 2 * edge)
    }

    var busy = [Bool](repeating: false, count: across * down)
    pixels.withUnsafeBufferPointer { px in
      for cy in 0..<down {
        for cx in 0..<across {
          busy[cy * across + cx] = Self.detailed(
            px, x: cx * side, y: cy * side, side: side, width: width, height: height, row: row, kept)
        }
      }
    }
    bridge(&busy, across: across, down: down)
    box(&busy, across: across, down: down)

    for cy in 0..<down {
      for cx in 0..<across where busy[cy * across + cx] {
        let part = Part(x: cx * side, y: cy * side, width: side, height: side)
        let near = kept.filter { meet($0, part) }
        for y in part.y..<min(height, part.y + side) {
          for x in part.x..<min(width, part.x + side) where !near.contains(where: { $0.contains(x, y) }) {
            let at = y * row + x * 4
            (pixels[at], pixels[at + 1], pixels[at + 2], pixels[at + 3]) = (grey, grey, grey, 255)
          }
        }
      }
    }
  }

  private static func meet(_ a: Part, _ b: Part) -> Bool {
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  }

  /// Whether there's anything to see in the square, besides what's kept.
  private static func detailed(
    _ px: UnsafeBufferPointer<UInt8>, x: Int, y: Int, side: Int, width: Int, height: Int, row: Int,
    _ kept: [Part]
  ) -> Bool {
    let near = kept.filter { meet($0, Part(x: x, y: y, width: side, height: side)) }
    var low: (UInt8, UInt8, UInt8) = (255, 255, 255)
    var high: (UInt8, UInt8, UInt8) = (0, 0, 0)
    // One pixel into the next squares: an edge right between two isn't missed.
    for py in y..<min(height, y + side + 1) {
      for qx in x..<min(width, x + side + 1) {
        if !near.isEmpty, near.contains(where: { $0.contains(qx, py) }) { continue }
        let at = py * row + qx * 4
        let (r, g, b) = (px[at], px[at + 1], px[at + 2])
        low = (min(low.0, r), min(low.1, g), min(low.2, b))
        high = (max(high.0, r), max(high.1, g), max(high.2, b))
      }
    }
    func far(_ low: UInt8, _ high: UInt8) -> Bool { Int(high) - Int(low) >= detail }
    return far(low.0, high.0) || far(low.1, high.1) || far(low.2, high.2)
  }

  /// A line of words is one bar: how long each word is isn't to be seen.
  private static func bridge(_ busy: inout [Bool], across: Int, down: Int) {
    for cy in 0..<down {
      var last: Int?
      for cx in 0..<across where busy[cy * across + cx] {
        if let last, cx - last <= gap + 1 { for at in last..<cx { busy[cy * across + at] = true } }
        last = cx
      }
    }
  }

  /// What hangs together and is a line's height is one box: no letter that's taller stands out.
  private static func box(_ busy: inout [Bool], across: Int, down: Int) {
    var seen = [Bool](repeating: false, count: busy.count)
    for start in busy.indices where busy[start] && !seen[start] {
      var found = [start]
      seen[start] = true
      var next = 0
      var (left, right, top, bottom) = (across, 0, down, 0)
      while next < found.count {
        let (cx, cy) = (found[next] % across, found[next] / across)
        next += 1
        (left, right, top, bottom) = (min(left, cx), max(right, cx), min(top, cy), max(bottom, cy))
        for (nx, ny) in [(cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)]
        where nx >= 0 && ny >= 0 && nx < across && ny < down {
          let at = ny * across + nx
          if busy[at], !seen[at] {
            seen[at] = true
            found.append(at)
          }
        }
      }
      guard bottom - top < line else { continue }
      for cy in top...bottom {
        for cx in left...right {
          busy[cy * across + cx] = true
          seen[cy * across + cx] = true
        }
      }
    }
  }
}
