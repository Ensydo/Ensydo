import Foundation
import Observation

/// The picture editor: the `doc` with its undo and redo, the tool, and the fingers on the canvas: one
/// draws or drags the crop, two pinch and pan. All of it in points of the canvas.
// @feature:attachments.edit-picture
@MainActor @Observable public final class PictureEdit {
  public enum Tab: Hashable, Sendable { case crop, draw }

  /// Red, orange, yellow, green, teal, blue, purple, pink, white, black: the web's, saved into the
  /// picture and so none of the app's own.
  public static let colors = [
    0xEF4444, 0xF97316, 0xFACC15, 0x22C55E, 0x14B8A6, 0x3B82F6, 0x8B5CF6, 0xEC4899, 0xFFFFFF, 0x111111,
  ]
  /// The lines' widths on screen.
  public static let sizes = [3, 6, 12]
  private static let closest = 8.0

  /// The picture's own size.
  public let width: Int
  public let height: Int

  public private(set) var doc: PictureDoc
  private var past: [PictureDoc] = []
  private var future: [PictureDoc] = []
  public var canUndo: Bool { !past.isEmpty }
  public var canRedo: Bool { !future.isEmpty }
  /// Whether saving would change the picture.
  public var changed: Bool { doc != start }
  /// Told of every step, undone ones too; nil: nothing is changed any more.
  @ObservationIgnored public var onStep: ((PictureDoc?) -> Void)?

  /// None at first, so that no finger draws before a tool is picked.
  public private(set) var tab: Tab?
  public private(set) var tool = DrawTool.pen
  public private(set) var color = PictureEdit.colors[0]
  public private(set) var size = PictureEdit.sizes[1]
  /// The crop's locked width / height; nil: free.
  public private(set) var aspect: Double?
  /// The colours show in place of the tools.
  public var palette = false
  /// The mark being drawn.
  public private(set) var live: PictureMark?
  /// The crop is being dragged: its thirds show.
  public private(set) var cropping = false

  private var zoom = 1.0
  private var pan = Pt(0, 0)
  private var room = Pt(0, 0)

  @ObservationIgnored private let start: PictureDoc
  /// From the whole picture's size: zoomed in on a number to cover it, the squares aren't small
  /// enough to read it by.
  @ObservationIgnored private let blurSquare: Double

  public init(_ width: Int, _ height: Int) {
    (self.width, self.height) = (width, height)
    start = PictureDoc(width, height)
    doc = start
    let (w, h) = (Double(width), Double(height))
    blurSquare = min(max(w, h) / 50, min(w, h) / 20)
  }

  // MARK: Where it shows

  /// The canvas's size.
  public func canvas(_ width: Double, _ height: Double) {
    if room != Pt(width, height) { room = Pt(width, height) }
  }

  public var isReady: Bool { room.x > 0 && room.y > 0 }
  private var turned: Turned { Turned(doc.turns, width, height) }

  /// Whether there's a crop or a turn to reset.
  public var cropped: Bool {
    let all = turned
    return doc.turns != 0 || !doc.crop.isFull(all.w, all.h)
  }

  /// The turned picture's pixels to the canvas's: all of it while cropping, else what's cropped,
  /// zoomed.
  private var view: Affine {
    let crops = tab == .crop
    let all = turned
    let r = crops ? PictureArea(0, 0, all.w, all.h) : doc.crop
    let pad = crops ? 28.0 : 12
    let s = max(1e-6, min((room.x - 2 * pad) / r.w, (room.y - 2 * pad) / r.h))
    let fit = Affine(scale: s, room.x / 2 - s * (r.x + r.w / 2), room.y / 2 - s * (r.y + r.h / 2))
    if crops { return fit }
    return Affine(
      scale: zoom, room.x / 2 + pan.x - zoom * room.x / 2, room.y / 2 + pan.y - zoom * room.y / 2) * fit
  }

  /// The original's pixels to the canvas's.
  public var toScreen: Affine { view * turned.matrix }

  /// The crop on the canvas.
  public var screenCrop: PictureArea {
    let view = view
    let a = view.at(Pt(doc.crop.x, doc.crop.y))
    let b = view.at(Pt(doc.crop.x + doc.crop.w, doc.crop.y + doc.crop.h))
    return PictureArea(a.x, a.y, b.x - a.x, b.y - a.y)
  }

  // MARK: The buttons

  private func commit(_ next: PictureDoc, over before: PictureDoc? = nil) {
    let before = before ?? doc
    // A second Reset, or the aspect it has already: nothing to undo.
    guard next != before else { return }
    past.append(before)
    future = []
    doc = next
    tell()
  }

  private func tell() { onStep?(changed ? doc : nil) }

  public func undo() {
    guard let last = past.popLast() else { return }
    future.append(doc)
    doc = last
    tell()
  }

  public func redo() {
    guard let next = future.popLast() else { return }
    past.append(doc)
    doc = next
    tell()
  }

  public func crop() { show(.crop) }

  /// With the tool it had, unless another is picked.
  public func draw(_ with: DrawTool? = nil) {
    if let with { tool = with }
    show(.draw)
  }

  private func show(_ next: Tab) {
    palette = false
    // Another tool keeps the place that's zoomed to.
    guard tab != next else { return }
    tab = next
    zoom = 1
    pan = Pt(0, 0)
  }

  public func paint(_ with: Int) {
    color = with
    palette = false
  }

  public func nextSize() {
    let at = Self.sizes.firstIndex(of: size) ?? 0
    size = Self.sizes[(at + 1) % Self.sizes.count]
  }

  public func rotate() {
    commit(doc.rotated(width, height))
    aspect = aspect.map { 1 / $0 }
  }

  public func lock(_ to: Double?) {
    aspect = to
    guard let to else { return }
    var next = doc
    next.crop = doc.crop.with(aspect: to)
    commit(next)
  }

  public func resetCrop() {
    aspect = nil
    var next = doc
    (next.turns, next.crop) = (0, start.crop)
    commit(next)
  }

  // MARK: The fingers

  /// In the order they came.
  @ObservationIgnored private var fingers: [(id: Int, at: Pt)] = []
  private struct Pinch {
    let apart: Double
    let mid: Pt
    let zoom: Double
    let pan: Pt
  }
  @ObservationIgnored private var pinch: Pinch?
  /// A pinch ended: the finger that's left does nothing until it lifts.
  @ObservationIgnored private var spent = false
  private struct Drag {
    let grip: CropGrip
    let from: Pt
    let before: PictureDoc
  }
  @ObservationIgnored private var drag: Drag?

  private var two: (apart: Double, mid: Pt) {
    let (a, b) = (fingers[0].at, fingers[1].at)
    return ((b - a).length, Pt((a.x + b.x) / 2, (a.y + b.y) / 2))
  }

  // @feature:attachments.edit-picture-pinch
  public func down(_ id: Int, _ p: Pt) {
    fingers.removeAll { $0.id == id }
    fingers.append((id, p))
    if fingers.count == 2 {
      // What the first finger began was the start of a pinch.
      dropBegun()
      if tab == .crop {
        spent = true
      } else {
        let (apart, mid) = two
        pinch = Pinch(apart: max(1, apart), mid: mid, zoom: zoom, pan: pan)
      }
      return
    }
    guard fingers.count == 1, !spent else { return }
    switch tab {
    case .crop:
      guard let grip = CropGrip(screenCrop, at: p, locked: aspect != nil, reach: 28) else { return }
      drag = Drag(grip: grip, from: p, before: doc)
      cropping = true
    case .draw:
      let m = toScreen
      live = PictureMark(
        tool, color: color, size: tool == .blur ? blurSquare : Double(size) / m.scale, [m.inverse.at(p)])
    case nil: break
    }
  }

  public func move(_ id: Int, _ p: Pt) {
    guard let at = fingers.firstIndex(where: { $0.id == id }) else { return }
    fingers[at].at = p
    if let pinch {
      guard fingers.count == 2 else { return }
      let (apart, mid) = two
      zoom(to: min(Self.closest, max(1, pinch.zoom * apart / pinch.apart)), pinch, mid)
    } else if let live {
      let m = toScreen
      let q = m.inverse.at(p)
      if live.tool != .pen {
        self.live = PictureMark(live.tool, color: live.color, size: live.size, [live.from, q])
      } else if (q - live.to).length * m.scale >= 1.5 {
        self.live = PictureMark(live.tool, color: live.color, size: live.size, live.points + [q])
      }
    } else if let drag {
      let s = view.scale
      let all = turned
      doc.crop = drag.before.crop.dragged(
        drag.grip, by: Pt((p.x - drag.from.x) / s, (p.y - drag.from.y) / s), in: all.w, all.h,
        least: 48 / s, aspect: aspect)
    }
  }

  /// Zoomed to `z`, what was under the pinch's middle when it began now under `to`.
  private func zoom(to z: Double, _ began: Pinch, _ to: Pt) {
    let c = Pt(room.x / 2, room.y / 2)
    let px = (began.mid.x - c.x - began.pan.x) / began.zoom
    let py = (began.mid.y - c.y - began.pan.y) / began.zoom
    zoom = z
    // Never dragged out of sight: the picture's edge stops at the canvas's middle.
    func held(_ at: Double, _ most: Double) -> Double { min(most, max(-most, at)) }
    pan = z == 1 ? Pt(0, 0) : Pt(held(to.x - c.x - z * px, c.x * z), held(to.y - c.y - z * py, c.y * z))
  }

  public func up(_ id: Int) {
    guard let at = fingers.firstIndex(where: { $0.id == id }) else { return }
    fingers.remove(at: at)
    if pinch != nil {
      pinch = nil
      spent = !fingers.isEmpty
      return
    }
    if fingers.isEmpty { spent = false }
    if let mark = live {
      live = nil
      // Zoomed in, a blur may well be smaller than one of its squares.
      let tap = mark.tool == .blur && (mark.to - mark.from).length * toScreen.scale < 8
      guard !mark.isTiny, !tap else { return }
      var next = doc
      next.marks.append(mark)
      commit(next)
    } else if let drag {
      self.drag = nil
      cropping = false
      commit(doc, over: drag.before)
    }
  }

  /// The touch was taken away: what a finger had begun goes.
  public func cancelled() {
    fingers = []
    pinch = nil
    spent = false
    dropBegun()
  }

  private func dropBegun() {
    live = nil
    if let drag { doc = drag.before }
    drag = nil
    cropping = false
  }
}
