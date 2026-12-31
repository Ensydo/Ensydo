import Foundation

/// The colours a diagram is drawn with, as `#rrggbb`: Mermaid's own maths needs opaque ones.
public struct DiagramTheme: Hashable, Sendable, Encodable {
  public let dark: Bool
  public let background, foreground, muted, mutedForeground, border, card: String
  public let fontFamily: String

  public init(
    dark: Bool, background: String, foreground: String, muted: String, mutedForeground: String,
    border: String, card: String, fontFamily: String = "-apple-system"
  ) {
    self.dark = dark
    self.background = background
    self.foreground = foreground
    self.muted = muted
    self.mutedForeground = mutedForeground
    self.border = border
    self.card = card
    self.fontFamily = fontFamily
  }

  /// As the page reads it.
  public var json: String { (try? JSONEncoder().encode(self)).map { String(decoding: $0, as: UTF8.self) } ?? "{}" }
}

/// What drawing a diagram came to.
public enum DiagramAnswer: Hashable, Sendable {
  /// A PNG, and its size in points.
  case drawn(Data, width: Double, height: Double)
  /// Mermaid can't draw this text, or never got done with it.
  case failed
  /// Nothing drew it: not remembered, so it's tried again.
  case away

  /// The page's answer (`diagram.js`). Mermaid's own words stay out: they quote the text.
  public init(page json: String) {
    struct Page: Decodable {
      let png: Data
      let width, height: Double
    }
    guard let page = try? JSONDecoder().decode(Page.self, from: Data(json.utf8)), !page.png.isEmpty,
      page.width.isFinite, page.height.isFinite, page.width > 0, page.height > 0
    else {
      self = .failed
      return
    }
    self = .drawn(page.png, width: page.width, height: page.height)
  }
}

@MainActor
public protocol DiagramRenderer: AnyObject {
  func draw(_ source: String, _ theme: DiagramTheme) async -> DiagramAnswer
}

/// The diagrams in notes, in front of the one renderer (Android's `DiagramDrawer`): each is drawn
/// once in a look and kept, the newest up to `most` bytes, and one is drawn at a time.
// @feature:tasks.description-diagrams
@MainActor
public final class Diagrams {
  private struct Key: Hashable {
    let source: String
    let theme: DiagramTheme
  }

  private let renderer: any DiagramRenderer
  private let most: Int
  private var kept: [Key: DiagramAnswer] = [:]
  /// Oldest first.
  private var order: [Key] = []
  private var sizes: [String: (width: Double, height: Double)] = [:]
  private var drawing: [Key: Task<DiagramAnswer, Never>] = [:]
  private var last: Task<DiagramAnswer, Never>?

  public init(_ renderer: any DiagramRenderer, most: Int = 24 << 20) {
    self.renderer = renderer
    self.most = most
  }

  /// The one drawn already, if it was.
  public func known(_ source: String, _ theme: DiagramTheme) -> DiagramAnswer? {
    kept[Key(source: source, theme: theme)]
  }

  /// How large it was the last time, in any look: its place is kept while it's drawn again.
  public func size(_ source: String) -> (width: Double, height: Double)? { sizes[source] }

  public func draw(_ source: String, _ theme: DiagramTheme) async -> DiagramAnswer {
    let key = Key(source: source, theme: theme)
    if let answer = kept[key] {
      order.removeAll { $0 == key }
      order.append(key)
      return answer
    }
    if let under = drawing[key] { return await under.value }
    let before = last
    let task = Task {
      _ = await before?.value
      let answer = await renderer.draw(source, theme)
      drawing[key] = nil
      keep(answer, key)
      return answer
    }
    (drawing[key], last) = (task, task)
    return await task.value
  }

  private func keep(_ answer: DiagramAnswer, _ key: Key) {
    if answer == .away { return }
    kept[key] = answer
    order.append(key)
    if case .drawn(_, let width, let height) = answer { sizes[key.source] = (width, height) }
    while order.count > 1, order.count > 200 || kept.values.reduce(0, { $0 + $1.bytes }) > most {
      let oldest = order.removeFirst()
      kept[oldest] = nil
      if sizes.count > 200 { sizes[oldest.source] = nil }
    }
  }
}

extension DiagramAnswer {
  fileprivate var bytes: Int { if case .drawn(let png, _, _) = self { png.count } else { 0 } }
}
