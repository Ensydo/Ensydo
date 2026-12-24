import EnsydoKit
import SwiftUI

/// Every Lucide icon a list can have, by name: the shapes `pnpm icons:android` writes
/// (lucide.json, copied into the app by scripts/build.sh). Read once, off the main thread.
actor LucideSet {
  static let shared = LucideSet()
  private struct File: Decodable {
    var icons: [String: [String]] = [:]
    /// Lucide's old names.
    var aliases: [String: String] = [:]
    /// What finds each, in English and German.
    var words: [String: String] = [:]
    var groups: [Group] = []
  }
  struct Group: Decodable, Identifiable, Hashable {
    let id: String
    let icons: [String]
  }
  private var file: File?

  private func read() -> File {
    let file =
      file
      ?? Bundle.main.url(forResource: "lucide", withExtension: "json")
      .flatMap { try? Data(contentsOf: $0) }
      .flatMap { try? JSONDecoder().decode(File.self, from: $0) } ?? File()
    self.file = file
    return file
  }

  /// The everyday ones, to browse.
  func groups() -> [Group] { read().groups }

  /// The icons a search finds: each word begins one of an icon's own; found by name come first.
  func search(_ query: String) -> [String] {
    let file = read()
    func fold(_ s: some StringProtocol) -> String {
      s.folding(options: [.caseInsensitive, .diacriticInsensitive], locale: nil)
    }
    func split(_ s: String) -> [Substring] { s.split { $0 == " " || $0 == "-" } }
    let wanted = split(fold(query))
    guard !wanted.isEmpty else { return [] }
    var named: [String] = []
    var tagged: [String] = []
    for name in file.icons.keys.sorted() {
      let own = split(name)
      let rest = split(fold(file.words[name] ?? ""))
      if wanted.allSatisfy({ w in own.contains { $0.hasPrefix(w) } }) {
        named.append(name)
      } else if wanted.allSatisfy({ w in (own + rest).contains { $0.hasPrefix(w) } }) {
        tagged.append(name)
      }
    }
    return Array((named + tagged).prefix(200))
  }

  func path(_ name: String) -> Path? {
    let file = read()
    return (file.icons[name] ?? file.aliases[name].flatMap { file.icons[$0] }).map(SVGPath.path)
  }
}

/// The lists' icons drawn so far: a row that scrolls back in has its icon at once.
@MainActor private var drawn: [String: Path] = [:]

/// A list's icon in its colour: a Lucide icon or an emoji.
struct ListIconView: View {
  let icon: ListIcon
  let color: Color
  var size: CGFloat = 20
  @State private var loaded: (name: String, path: Path)?
  @ScaledMetric(relativeTo: .body) private var scale = 1.0

  var body: some View {
    let side = size * scale
    Group {
      switch icon {
      case .emoji(let emoji):
        Text(emoji).font(.system(size: side * 0.85))
      case .lucide(let name):
        let path = drawn[name] ?? (loaded?.name == name ? loaded?.path : nil)
        SVGShape(path: path ?? Path())
          .stroke(color, style: .init(lineWidth: side / 12, lineCap: .round, lineJoin: .round))
          .task(id: name) {
            // Seen as missing: another row may have read it since, which redraws nothing here.
            guard path == nil else { return }
            var read = drawn[name]
            if read == nil { read = await LucideSet.shared.path(name) }
            guard let read else { return }
            drawn[name] = read
            loaded = (name, read)
          }
      }
    }
    .frame(width: side, height: side)
    .accessibilityHidden(true)
  }
}

/// A path drawn on a 24 × 24 field, in whatever size it gets.
struct SVGShape: Shape {
  let path: Path
  nonisolated func path(in rect: CGRect) -> Path {
    path.applying(
      CGAffineTransform(translationX: rect.minX, y: rect.minY)
        .scaledBy(x: rect.width / 24, y: rect.height / 24))
  }
}

/// Reads SVG path data (all commands but none of SVG's other shapes: lucide.json has paths only).
nonisolated enum SVGPath {
  static func path(_ shapes: [String]) -> Path {
    var out = Path()
    for d in shapes { append(d, to: &out) }
    return out
  }

  private static func append(_ d: String, to path: inout Path) {
    var scan = Scan(d)
    var at = CGPoint.zero
    var start = CGPoint.zero
    /// The last curve's second control point, for `S` and `T`.
    var control: CGPoint?
    var last: Character = "M"
    while let command = scan.command(after: last) {
      let relative = command.isLowercase
      let from = relative ? at : .zero
      func point() -> CGPoint? {
        guard let x = scan.number(), let y = scan.number() else { return nil }
        return CGPoint(x: from.x + x, y: from.y + y)
      }
      var next: CGPoint?
      switch command.uppercased() {
      case "M":
        guard let p = point() else { return }
        path.move(to: p)
        at = p
        start = p
      case "L":
        guard let p = point() else { return }
        path.addLine(to: p)
        at = p
      case "H":
        guard let x = scan.number() else { return }
        at.x = from.x + x
        path.addLine(to: at)
      case "V":
        guard let y = scan.number() else { return }
        at.y = from.y + y
        path.addLine(to: at)
      case "C":
        guard let a = point(), let b = point(), let p = point() else { return }
        path.addCurve(to: p, control1: a, control2: b)
        at = p
        next = b
      case "S":
        guard let b = point(), let p = point() else { return }
        let a = "CS".contains(last.uppercased()) ? mirror(control, at) : at
        path.addCurve(to: p, control1: a, control2: b)
        at = p
        next = b
      case "Q":
        guard let a = point(), let p = point() else { return }
        path.addQuadCurve(to: p, control: a)
        at = p
        next = a
      case "T":
        guard let p = point() else { return }
        let a = "QT".contains(last.uppercased()) ? mirror(control, at) : at
        path.addQuadCurve(to: p, control: a)
        at = p
        next = a
      case "A":
        guard let rx = scan.number(), let ry = scan.number(), let turn = scan.number(),
          let large = scan.flag(), let sweep = scan.flag(), let p = point()
        else { return }
        arc(&path, from: at, to: p, rx: rx, ry: ry, turn: turn, large: large, sweep: sweep)
        at = p
      case "Z":
        path.closeSubpath()
        at = start
      default: return
      }
      control = next
      last = command
    }
  }

  private static func mirror(_ control: CGPoint?, _ at: CGPoint) -> CGPoint {
    guard let control else { return at }
    return CGPoint(x: 2 * at.x - control.x, y: 2 * at.y - control.y)
  }

  /// An SVG arc as cubic curves (the SVG specification, "Elliptical arc implementation notes").
  private static func arc(
    _ path: inout Path, from a: CGPoint, to b: CGPoint, rx: Double, ry: Double, turn: Double,
    large: Bool, sweep: Bool
  ) {
    var rx = abs(rx)
    var ry = abs(ry)
    guard rx > 0, ry > 0, a != b else { return path.addLine(to: b) }
    let phi = turn * .pi / 180
    let (dx, dy) = ((a.x - b.x) / 2, (a.y - b.y) / 2)
    let x = cos(phi) * dx + sin(phi) * dy
    let y = -sin(phi) * dx + cos(phi) * dy
    let grow = x * x / (rx * rx) + y * y / (ry * ry)
    if grow > 1 {
      rx *= grow.squareRoot()
      ry *= grow.squareRoot()
    }
    let below = rx * rx * y * y + ry * ry * x * x
    let k = max(0, (rx * rx * ry * ry - below) / below).squareRoot() * (large == sweep ? -1 : 1)
    let (cx, cy) = (k * rx * y / ry, -k * ry * x / rx)
    let from = atan2((y - cy) / ry, (x - cx) / rx)
    var by = atan2((-y - cy) / ry, (-x - cx) / rx) - from
    if sweep, by < 0 { by += 2 * .pi }
    if !sweep, by > 0 { by -= 2 * .pi }
    let place = CGAffineTransform(
      translationX: (a.x + b.x) / 2 + cos(phi) * cx - sin(phi) * cy,
      y: (a.y + b.y) / 2 + sin(phi) * cx + cos(phi) * cy
    ).rotated(by: phi).scaledBy(x: rx, y: ry)
    let steps = max(1, Int((abs(by) / (.pi / 2)).rounded(.up)))
    let step = by / Double(steps)
    let reach = 4 / 3 * tan(step / 4)
    for i in 0..<steps {
      let t = from + Double(i) * step
      let u = t + step
      func on(_ x: Double, _ y: Double) -> CGPoint { CGPoint(x: x, y: y).applying(place) }
      path.addCurve(
        to: i == steps - 1 ? b : on(cos(u), sin(u)),
        control1: on(cos(t) - reach * sin(t), sin(t) + reach * cos(t)),
        control2: on(cos(u) + reach * sin(u), sin(u) - reach * cos(u)))
    }
  }

  nonisolated private struct Scan {
    private let text: [Character]
    private var i = 0
    init(_ d: String) { text = Array(d) }

    private mutating func skip() {
      while i < text.count, text[i] == "," || text[i].isWhitespace { i += 1 }
    }

    /// The next command; numbers without one repeat the last (a line after a move).
    mutating func command(after last: Character) -> Character? {
      skip()
      guard i < text.count else { return nil }
      if text[i].isLetter {
        i += 1
        return text[i - 1]
      }
      return last == "M" ? "L" : last == "m" ? "l" : last.uppercased() == "Z" ? nil : last
    }

    mutating func number() -> Double? {
      skip()
      let from = i
      if i < text.count, "+-".contains(text[i]) { i += 1 }
      var dot = false
      while i < text.count {
        if text[i] == ".", !dot {
          dot = true
        } else if !text[i].isASCII || !text[i].isNumber {
          break
        }
        i += 1
      }
      if i < text.count, "eE".contains(text[i]) {
        i += 1
        if i < text.count, "+-".contains(text[i]) { i += 1 }
        while i < text.count, text[i].isNumber { i += 1 }
      }
      return Double(String(text[from..<i]))
    }

    /// An arc's flag, which may stand right before the next number (`01.5`).
    mutating func flag() -> Bool? {
      skip()
      guard i < text.count, "01".contains(text[i]) else { return nil }
      i += 1
      return text[i - 1] == "1"
    }
  }
}
