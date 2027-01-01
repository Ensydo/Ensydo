import Foundation

/// Where a page's name is on its way from its row into the bar above, by how far the page is
/// scrolled: up with the finger, smaller and to where a name in the bar begins. It ends left
/// aligned, beside the back button if there is one.
public struct TitleGlide: Equatable, Sendable {
  public struct Spot: Equatable, Sendable {
    public let x: CGFloat
    /// From the middle of its row.
    public let y: CGFloat
    public let scale: CGFloat

    public init(x: CGFloat, y: CGFloat, scale: CGFloat) {
      (self.x, self.y, self.scale) = (x, y, scale)
    }
  }

  /// A button in the bar, and the room between it and the name.
  static let button: CGFloat = 44
  static let gap: CGFloat = 8
  /// Where the bar's first button stands, and how far a name keeps from the window's own.
  static let margin: CGFloat = 16
  static let near: CGFloat = 4

  /// From the middle of the row to the middle of the bar.
  public let way: CGFloat
  /// Where the row begins, and the bar's buttons.
  public let side: CGFloat
  /// Where the name begins in the bar.
  public let end: CGFloat
  /// Its size in the bar.
  public let small: CGFloat
  /// Between the window's buttons and the page's own there may be too little room for a word: a
  /// tab's name that would be cut off there is left out of the bar.
  public let whole: Bool
  /// Half the height of its letters, at full size.
  let half: CGFloat
  /// How much sooner it's sideways and small than up: the farther it ends, the more.
  private var haste: CGFloat = 3

  /// `lead`: what the window's own buttons take where the bar begins, on an iPad, a few points of
  /// air included. The back button stands after them.
  public init(
    way: CGFloat, back: Bool, size: CGFloat, small: CGFloat, side: CGFloat = 16, lead: CGFloat = 0
  ) {
    self.way = max(way, 1)
    self.side = side
    let first = max(side, Self.margin + lead) + Self.button + Self.gap
    end = back ? first : max(side, lead > 0 ? lead + Self.near : 0)
    whole = lead > 0 && !back
    self.small = min(1, small / size)
    half = size * 0.42
    while lead > 0, haste < 12, !passes(haste) { haste += 0.5 }
  }

  /// Pulled down past the top it goes along too.
  public func at(_ scrolled: CGFloat) -> Spot { at(scrolled, haste: haste) }

  private func at(_ scrolled: CGFloat, haste: CGFloat) -> Spot {
    let t = min(max(scrolled / way, 0), 1)
    // Sideways and smaller at first, to be past the buttons before it's beside them.
    let q = 1 - pow(1 - t, haste)
    return Spot(x: side + (end - side) * q, y: -min(scrolled, way), scale: 1 - (1 - small) * q)
  }

  /// The widest a name may be in the bar, at its full size, beside buttons that take `tools` at the
  /// other end: a longer one ends in an ellipsis there.
  public func room(in page: CGFloat, tools: CGFloat) -> CGFloat {
    max((page - side - end - (tools > 0 ? tools + Self.gap : 0)) / small, 0)
  }

  /// A name of this width, no wider than its `room`. A long one gets small a bit sooner, so that
  /// it's off the buttons at the other end all the way.
  public func at(
    _ scrolled: CGFloat, width: CGFloat, in page: CGFloat, tools: CGFloat
  ) -> Spot {
    guard tools > 0, width > 0 else { return at(scrolled) }
    let left = page - side - tools - Self.gap
    var haste = haste
    while haste < 12, !clears(width, left: left, haste: haste) { haste += 0.5 }
    return at(scrolled, haste: haste)
  }

  /// Whether its upper left corner stays off the round button it ends beside.
  private func passes(_ haste: CGFloat) -> Bool {
    guard end > side else { return true }
    let r = Self.button / 2
    return (0...40).allSatisfy { step in
      let spot = at(way * CGFloat(step) / 40, haste: haste)
      let x = spot.x - (end - Self.gap - r)
      let y = max(0, way + spot.y - half * spot.scale)
      return y > r + 2 || x > 0 && (x * x + y * y).squareRoot() > r + 2
    }
  }

  private func clears(_ width: CGFloat, left: CGFloat, haste: CGFloat) -> Bool {
    (0...40).allSatisfy { step in
      let spot = at(way * CGFloat(step) / 40, haste: haste)
      guard let edge = Self.edge(above: way + spot.y - half * spot.scale) else { return true }
      return spot.x + width * spot.scale <= left + edge + 0.5
    }
  }

  /// A name too long for the bar stands on the page in full, on two lines if it needs them. On its
  /// way the short one comes under it before it goes: the letters they share stay as they are, and
  /// it's quick, or a held finger shows the end of the name twice. It's gone before it's beside the
  /// buttons.
  public func inFull(_ scrolled: CGFloat) -> (long: CGFloat, short: CGFloat) {
    let t = scrolled / way
    return (1 - min(max((t - 0.12) / 0.04, 0), 1), min(max((t - 0.08) / 0.04, 0), 1))
  }

  /// How far a button's round end goes back at the height of letters that begin `distance` below
  /// the bar's middle; nil where they're below the button.
  static func edge(above distance: CGFloat) -> CGFloat? {
    let r = button / 2
    if distance >= r { return nil }
    if distance <= 0 { return 0 }
    return r - (r * r - distance * distance).squareRoot()
  }
}
