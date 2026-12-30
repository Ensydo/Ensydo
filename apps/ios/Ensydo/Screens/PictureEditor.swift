import EnsydoKit
import QuickLook
import SwiftUI

/// A picture on its own, with Edit, and its editor in the same place: a black page of its own.
// @feature:attachments.edit-picture
struct PictureViewer: View {
  /// One that's open here.
  struct Look: Identifiable {
    let file: Attachment
    let opened: OpenedFile
    /// In the editor at once.
    var editing = false
    var id: String { opened.id }
  }
  let look: Look
  let draft: () -> PictureDraft
  let close: () -> Void
  let save: (PictureDraft, PictureDoc) -> Void
  @State private var editing: Bool

  init(
    _ look: Look, draft: @escaping () -> PictureDraft, close: @escaping () -> Void,
    save: @escaping (PictureDraft, PictureDoc) -> Void
  ) {
    self.look = look
    self.draft = draft
    self.close = close
    self.save = save
    _editing = State(initialValue: look.editing)
  }

  var body: some View {
    ZStack {
      if editing {
        PictureEditor(
          file: look.opened.url, begin: draft, leave: { look.editing ? close() : (editing = false) },
          save: save
        )
        .transition(.opacity)
      } else {
        NavigationStack {
          Preview(url: look.opened.url)
            .ignoresSafeArea()
            .navigationTitle(Text(verbatim: look.file.name))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
              ToolbarItem(placement: .topBarLeading) {
                Button("Done", action: close).accessibilityIdentifier("picture done")
              }
              ToolbarItemGroup(placement: .topBarTrailing) {
                ShareLink(item: look.opened.url)
                Button("picture.edit") { editing = true }.accessibilityIdentifier("picture edit")
              }
            }
        }
      }
    }
    .animation(.easeOut(duration: 0.2), value: editing)
    .tint(Tone.primaryText)
  }

  /// iOS's own viewer.
  private struct Preview: UIViewControllerRepresentable {
    let url: URL
    func makeCoordinator() -> Coordinator { Coordinator(url) }
    func makeUIViewController(context: Context) -> QLPreviewController {
      let shown = QLPreviewController()
      shown.dataSource = context.coordinator
      return shown
    }
    func updateUIViewController(_: QLPreviewController, context: Context) {}

    final class Coordinator: NSObject, QLPreviewControllerDataSource {
      let url: URL
      init(_ url: URL) { self.url = url }
      func numberOfPreviewItems(in _: QLPreviewController) -> Int { 1 }
      func previewController(_: QLPreviewController, previewItemAt _: Int) -> any QLPreviewItem {
        url as NSURL
      }
    }
  }
}

/// White on black, in both looks: nothing beside the picture has a colour.
private enum Ink {
  static let quiet = Color.white.opacity(0.12)
  static let meta = Color.white.opacity(0.7)
}

/// Crop (with a turn) and Draw, each with its options over the two (the web's ImageEditor.svelte).
// @feature:attachments.edit-picture
struct PictureEditor: View {
  let file: URL
  let begin: () -> PictureDraft
  let leave: () -> Void
  let save: (PictureDraft, PictureDoc) -> Void
  @State private var draft: PictureDraft?
  @State private var edit: PictureEdit?
  @State private var paint: PicturePaint?
  @State private var unreadable = false
  @State private var asking = false

  var body: some View {
    VStack(spacing: 0) {
      bar
      ZStack {
        Color.black
        if let edit, let paint {
          PictureCanvas(edit: edit, paint: paint)
          if edit.tab == .crop { CropFrame(edit: edit).allowsHitTesting(false) }
        } else if unreadable {
          Text("This picture can’t be edited.").type(Typography.body).foregroundStyle(Ink.meta)
        } else {
          ProgressView().tint(.white)
        }
      }
      .clipped()
      if let edit {
        options(edit).frame(maxWidth: .infinity).frame(height: 56).padding(.horizontal, 12)
        tabs(edit)
      }
    }
    .background(Color.black.ignoresSafeArea())
    .environment(\.colorScheme, .dark)
    // The crop's handles reach the screen's edges.
    .defersSystemGestures(on: .all)
    .alert("Discard your edits?", isPresented: $asking) {
      Button("Discard", role: .destructive, action: discard)
      Button("Keep editing", role: .cancel) {}
    }
    .unsaved(edit?.changed ?? false)
    // Neither saved nor discarded: its page went.
    .onDisappear {
      guard let draft, let edit else { return }
      draft.left(edit.changed ? edit.doc : nil)
    }
    .task {
      let file = file
      // Zoomed in it's still sharp.
      let read = await Task.detached(priority: .userInitiated) { PictureSource(file, side: 3000) }.value
      guard let read else { return unreadable = true }
      let made = PictureEdit(read.width, read.height)
      switch Launch.editPicture {
      case "crop": made.crop()
      case "draw": made.draw()
      default: break
      }
      let kept = begin()
      made.onStep = { kept.keep($0) }
      draft = kept
      paint = PicturePaint(read)
      edit = made
    }
  }

  private func discard() {
    draft?.drop()
    leave()
  }

  private var bar: some View {
    HStack(spacing: 0) {
      Round(icon: .close, name: "Cancel", fill: .clear, side: 48) {
        if edit?.changed == true { asking = true } else { discard() }
      }
      .accessibilityIdentifier("picture cancel")
      Spacer()
      if let edit {
        Round(icon: .restore, name: "Undo", fill: .clear, side: 48, act: edit.undo)
          .disabled(!edit.canUndo)
          .accessibilityIdentifier("picture undo")
        Round(icon: .redo, name: "Redo", fill: .clear, side: 48, act: edit.redo)
          .disabled(!edit.canRedo)
          .accessibilityIdentifier("picture redo")
        Spacer()
        Pill(text: Text("Save"), on: true) {
          if edit.changed, let draft { save(draft, edit.doc) } else { discard() }
        }
          .accessibilityIdentifier("picture save")
          .padding(.trailing, 8)
      }
    }
    .frame(height: 56)
    .padding(.horizontal, 4)
  }

  private func tabs(_ edit: PictureEdit) -> some View {
    HStack(spacing: 8) {
      Tab(icon: .crop, name: "Crop", on: edit.tab == .crop, act: edit.crop)
        .accessibilityIdentifier("picture crop")
      Tab(icon: .edit, name: "Draw", on: edit.tab == .draw) { edit.draw() }
        .accessibilityIdentifier("picture draw")
    }
    .padding(.horizontal, 12)
    .padding(.bottom, 8)
  }

  @ViewBuilder private func options(_ edit: PictureEdit) -> some View {
    switch edit.tab {
    case .crop: cropping(edit)
    case .draw where edit.palette: palette(edit)
    case .draw: drawing(edit)
    case nil: Color.clear
    }
  }

  private static let aspects: [(name: LocalizedStringKey?, is: String, ratio: Double?)] = [
    ("crop.free", "free", nil), ("Square", "1:1", 1), (nil, "4:3", 4.0 / 3), (nil, "3:4", 3.0 / 4),
    (nil, "16:9", 16.0 / 9),
  ]

  private func cropping(_ edit: PictureEdit) -> some View {
    HStack(spacing: 6) {
      ScrollView(.horizontal) {
        HStack(spacing: 6) {
          ForEach(Self.aspects, id: \.is) { one in
            Pill(text: one.name.map { Text($0) } ?? Text(verbatim: one.is), on: edit.aspect == one.ratio) {
              edit.lock(one.ratio)
            }
            .accessibilityAddTraits(edit.aspect == one.ratio ? .isSelected : [])
            .accessibilityIdentifier("picture aspect \(one.is)")
          }
          if edit.cropped {
            Pill(text: Text("Reset"), on: false, act: edit.resetCrop)
              .accessibilityIdentifier("picture reset")
          }
        }
      }
      .scrollIndicators(.hidden)
      Round(icon: .reset, name: "Rotate left", act: edit.rotate)
        .accessibilityIdentifier("picture rotate")
    }
  }

  private static let tools: [(tool: DrawTool, id: String, name: LocalizedStringKey, icon: Icon)] = [
    (.pen, "pen", "Pen", .edit), (.arrow, "arrow", "Arrow", .arrow), (.box, "box", "Box", .box),
    (.blur, "blur", "Blur", .blur),
  ]

  private func drawing(_ edit: PictureEdit) -> some View {
    HStack(spacing: 4) {
      ForEach(Self.tools, id: \.id) { one in
        let on = edit.tool == one.tool
        Round(icon: one.icon, name: one.name, on: on) { edit.draw(one.tool) }
          .accessibilityAddTraits(on ? .isSelected : [])
          .accessibilityIdentifier("picture \(one.id)")
      }
      if edit.tool == .blur {
        Text("Drag over what to hide").type(Typography.xs).foregroundStyle(Ink.meta)
          .lineLimit(2).minimumScaleFactor(0.7)
          .padding(.leading, 8)
        Spacer(minLength: 0)
      } else {
        Spacer(minLength: 0)
        Button { edit.palette = true } label: { Dot(color: edit.color, on: false) }
          .buttonStyle(Pressed())
          .accessibilityLabel("Colour")
          .accessibilityValue(Self.name(edit.color))
          .accessibilityIdentifier("picture colour")
        Button(action: edit.nextSize) {
          Circle().fill(.white).frame(width: CGFloat(edit.size + 2), height: CGFloat(edit.size + 2))
            .frame(width: 40, height: 40).background(Ink.quiet, in: .circle)
            .frame(width: 44, height: 44).contentShape(.circle)
        }
        .buttonStyle(Pressed())
        .accessibilityLabel("Line width")
        .accessibilityValue(Text(edit.size, format: .number))
        .accessibilityIdentifier("picture width")
      }
    }
  }

  private func palette(_ edit: PictureEdit) -> some View {
    HStack(spacing: 0) {
      ForEach(PictureEdit.colors, id: \.self) { color in
        Button { edit.paint(color) } label: {
          Dot(color: color, on: edit.color == color).frame(maxWidth: .infinity)
        }
        .buttonStyle(Pressed())
        .accessibilityLabel(Self.name(color))
        .accessibilityAddTraits(edit.color == color ? .isSelected : [])
      }
    }
  }

  private static func name(_ color: Int) -> String {
    let names = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"]
    guard let at = PictureEdit.colors.firstIndex(of: color) else { return "" }
    if at < names.count { return Words.color(names[at]) }
    return at == names.count ? String(localized: "White") : String(localized: "Black")
  }
}

// MARK: Buttons

private struct Pressed: ButtonStyle {
  @Environment(\.isEnabled) private var enabled
  func makeBody(configuration: Configuration) -> some View {
    configuration.label.opacity(!enabled ? 0.38 : configuration.isPressed ? 0.6 : 1)
  }
}

/// A round button with a picture; `on`: the chosen one, white.
private struct Round: View {
  let icon: Icon
  let name: LocalizedStringKey
  var fill = Ink.quiet
  var side: CGFloat = 40
  var on = false
  let act: () -> Void

  var body: some View {
    Button(action: act) {
      Glyph(icon, 20).dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .foregroundStyle(on ? .black : .white)
        .frame(width: side, height: side)
        .background(on ? .white : fill, in: .circle)
        .frame(width: max(44, side), height: max(44, side))
        .contentShape(.circle)
    }
    .buttonStyle(Pressed())
    .accessibilityLabel(name)
  }

}

/// A word in a pill; `on`: white.
private struct Pill: View {
  let text: Text
  let on: Bool
  let act: () -> Void

  var body: some View {
    Button(action: act) {
      text.type(Typography.bodyMedium).foregroundStyle(on ? .black : .white).lineLimit(1)
        .padding(.horizontal, 14)
        .frame(minHeight: 36)
        .background(on ? .white : Ink.quiet, in: .capsule)
        .frame(minHeight: 44)
        .contentShape(.rect)
    }
    .buttonStyle(Pressed())
    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
  }
}

private struct Tab: View {
  let icon: Icon
  let name: LocalizedStringKey
  let on: Bool
  let act: () -> Void

  var body: some View {
    Button(action: act) {
      HStack(spacing: 8) {
        Glyph(icon, 20)
        Text(name).type(Typography.bodyMedium)
      }
      .foregroundStyle(on ? .white : Ink.meta)
      .padding(.horizontal, 18)
      .frame(minHeight: 48)
      .background(on ? Ink.quiet : .clear, in: .capsule)
      .contentShape(.capsule)
    }
    .buttonStyle(Pressed())
    .accessibilityAddTraits(on ? .isSelected : [])
  }
}

/// A colour, ringed when it's the one. Black on the black shows by its rim.
private struct Dot: View {
  let color: Int
  let on: Bool

  var body: some View {
    Circle()
      .fill(
        Color(
          red: Double(color >> 16 & 0xFF) / 255, green: Double(color >> 8 & 0xFF) / 255,
          blue: Double(color & 0xFF) / 255)
      )
      .overlay { Circle().strokeBorder(.white.opacity(0.4), lineWidth: 1) }
      .padding(4)
      .overlay { if on { Circle().strokeBorder(.white, lineWidth: 2) } }
      .frame(width: 30, height: 30)
      .frame(minWidth: 30, minHeight: 44)
      .contentShape(.rect)
  }
}

// MARK: The picture

/// The crop on the canvas: what's outside it dimmed, its frame, and its handles, at the sides too
/// when it's free.
private struct CropFrame: View {
  let edit: PictureEdit

  var body: some View {
    let area = edit.screenCrop
    let thirds = edit.cropping
    let sides = edit.aspect == nil
    Canvas { on, size in
      let r = CGRect(x: area.x, y: area.y, width: area.w, height: area.h)
      var outside = Path(CGRect(origin: .zero, size: size))
      outside.addRect(r)
      on.fill(outside, with: .color(.black.opacity(0.6)), style: .init(eoFill: true))
      func line(_ from: CGPoint, _ to: CGPoint, _ width: CGFloat, _ shade: Double = 1) {
        let path = Path { $0.addLines([from, to]) }
        on.stroke(path, with: .color(.white.opacity(shade)), style: .init(lineWidth: width, lineCap: .round))
      }
      if thirds {
        for i in 1...2 {
          let (x, y) = (r.minX + r.width * CGFloat(i) / 3, r.minY + r.height * CGFloat(i) / 3)
          line(CGPoint(x: x, y: r.minY), CGPoint(x: x, y: r.maxY), 1, 0.4)
          line(CGPoint(x: r.minX, y: y), CGPoint(x: r.maxX, y: y), 1, 0.4)
        }
      }
      on.stroke(Path(r), with: .color(.white), lineWidth: 1.5)
      let long = min(20, r.width / 3, r.height / 3)
      for (x, into) in [(r.minX, long), (r.maxX, -long)] {
        for (y, down) in [(r.minY, long), (r.maxY, -long)] {
          line(CGPoint(x: x, y: y), CGPoint(x: x + into, y: y), 4)
          line(CGPoint(x: x, y: y), CGPoint(x: x, y: y + down), 4)
        }
      }
      guard sides else { return }
      for y in [r.minY, r.maxY] {
        line(CGPoint(x: r.midX - long / 2, y: y), CGPoint(x: r.midX + long / 2, y: y), 4)
      }
      for x in [r.minX, r.maxX] {
        line(CGPoint(x: x, y: r.midY - long / 2), CGPoint(x: x, y: r.midY + long / 2), 4)
      }
    }
    .accessibilityHidden(true)
  }
}

/// The picture with its marks; the fingers on it go to `edit`.
// @feature:attachments.edit-picture-pinch
private struct PictureCanvas: UIViewRepresentable {
  let edit: PictureEdit
  let paint: PicturePaint

  func makeUIView(context: Context) -> PictureCanvasView {
    let view = PictureCanvasView(edit, paint)
    view.isAccessibilityElement = true
    view.accessibilityLabel = String(localized: "Picture being edited")
    view.accessibilityIdentifier = "picture canvas"
    view.accessibilityTraits = [.image, .allowsDirectInteraction]
    return view
  }

  func updateUIView(_ view: PictureCanvasView, context: Context) {
    guard edit.isReady else { return }
    view.show(edit.doc.marks, edit.live, edit.toScreen, within: edit.tab == .crop ? nil : edit.screenCrop)
  }
}

/// The picture and each mark are layers in the picture's own pixels, moved and scaled as one: a
/// finger that draws or zooms redraws none of them.
private final class PictureCanvasView: UIView {
  private let edit: PictureEdit
  private let paint: PicturePaint
  /// What's outside the crop is cut off.
  private let cut = CALayer()
  private let picture = CALayer()
  private var kept: [(mark: PictureMark, layer: CALayer)] = []
  private var live: CALayer?

  init(_ edit: PictureEdit, _ paint: PicturePaint) {
    self.edit = edit
    self.paint = paint
    super.init(frame: .zero)
    isMultipleTouchEnabled = true
    cut.masksToBounds = true
    picture.anchorPoint = .zero
    picture.frame = CGRect(x: 0, y: 0, width: paint.source.width, height: paint.source.height)
    picture.contents = paint.source.image
    picture.minificationFilter = .trilinear
    cut.addSublayer(picture)
    layer.addSublayer(cut)
  }

  @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

  override func layoutSubviews() {
    super.layoutSubviews()
    edit.canvas(bounds.width, bounds.height)
  }

  func show(_ marks: [PictureMark], _ drawn: PictureMark?, _ matrix: Affine, within crop: PictureArea?) {
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    defer { CATransaction.commit() }
    let area = crop.map { CGRect(x: $0.x, y: $0.y, width: $0.w, height: $0.h) } ?? bounds
    cut.frame = area
    picture.setAffineTransform(
      CGAffineTransform(
        a: matrix.a, b: matrix.b, c: matrix.c, d: matrix.d, tx: matrix.e - area.minX,
        ty: matrix.f - area.minY))
    let same = zip(kept, marks).prefix { $0.mark == $1 }.count
    for gone in kept[same...] { gone.layer.removeFromSuperlayer() }
    kept.removeSubrange(same...)
    for i in same..<marks.count {
      let made = made(marks[i], paint.squares(i, of: marks))
      picture.addSublayer(made)
      kept.append((marks[i], made))
    }
    live?.removeFromSuperlayer()
    live = drawn.map { made($0, $0.tool == .blur ? paint.squares($0, over: marks) : nil) }
    if let live { picture.addSublayer(live) }
  }

  private func made(_ mark: PictureMark, _ squares: PicturePaint.Squares?) -> CALayer {
    guard mark.tool != .blur else {
      let layer = CALayer()
      guard let squares else { return layer }
      layer.frame = squares.at
      layer.contents = squares.image
      layer.magnificationFilter = .nearest
      // Where the picture is see-through: on black as all of it is, and nothing through the squares.
      layer.backgroundColor = UIColor.black.cgColor
      return layer
    }
    let line = shape(PicturePaint.line(mark), mark)
    if let tip = PicturePaint.tip(mark) {
      let head = shape(tip, mark)
      head.fillColor = PicturePaint.color(mark)
      line.addSublayer(head)
    }
    return line
  }

  private func shape(_ path: CGPath, _ mark: PictureMark) -> CAShapeLayer {
    let layer = CAShapeLayer()
    layer.path = path
    layer.strokeColor = PicturePaint.color(mark)
    layer.fillColor = nil
    layer.lineWidth = mark.size
    layer.lineCap = .round
    layer.lineJoin = .round
    return layer
  }

  // MARK: Fingers

  private func each(_ touches: Set<UITouch>, _ go: (Int, UITouch) -> Void) {
    for touch in touches.sorted(by: { $0.timestamp < $1.timestamp }) {
      go(ObjectIdentifier(touch).hashValue, touch)
    }
  }

  private func at(_ touch: UITouch) -> Pt {
    let p = touch.preciseLocation(in: self)
    return Pt(p.x, p.y)
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
    each(touches) { edit.down($0, at($1)) }
  }
  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
    each(touches) { id, touch in
      for one in event?.coalescedTouches(for: touch) ?? [touch] { edit.move(id, at(one)) }
    }
  }
  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
    each(touches) { id, _ in edit.up(id) }
  }
  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) { edit.cancelled() }
}
