import EnsydoKit
import SwiftUI

/// A note's Mermaid block as its diagram (Android's `DiagramBlock`): never larger than it is, a tap
/// shows it on its own, and Edit begins writing in its text. One that can't be drawn says so over
/// its text.
// @feature:tasks.description-diagrams
struct NoteDiagram<Code: View>: View {
  @Environment(\.colorScheme) private var scheme
  let source: String
  let edit: (() -> Void)?
  @ViewBuilder let code: Code
  @State private var shown: Shown?
  @State private var looking = false

  private enum Shown {
    case picture(DiagramPicture)
    case failed
  }

  var body: some View {
    let theme = DiagramTheme(scheme)
    ZStack(alignment: .topTrailing) {
      switch shown {
      case .picture(let picture):
        Button { looking = true } label: {
          Image(uiImage: picture.image).resizable()
            .aspectRatio(picture.size, contentMode: .fit)
            .frame(maxWidth: picture.size.width)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Diagram")
        .accessibilityHint("Shows it on its own")
        .accessibilityIdentifier("diagram")
        writing
      case .failed:
        VStack(alignment: .leading, spacing: 4) {
          Text("Can’t draw this diagram").type(Typography.xs).foregroundStyle(Tone.mutedForeground)
            .accessibilityIdentifier("diagram failed")
          code
        }
      case nil:
        place
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .task(id: Wanted(source: source, theme: theme)) { await draw(theme) }
    .fullScreenCover(isPresented: $looking) {
      if case .picture(let picture) = shown { DiagramViewer(picture: picture) { looking = false } }
    }
  }

  private struct Wanted: Hashable {
    let source: String
    let theme: DiagramTheme
  }

  @ViewBuilder private var writing: some View {
    if let edit {
      Button(action: edit) {
        Text("picture.edit").type(Typography.xs).foregroundStyle(Tone.mutedForeground)
          .padding(.horizontal, 10).padding(.vertical, 6)
          .background(Tone.muted, in: .capsule)
          // As large as a finger needs, without taking the room.
          .padding(10).contentShape(.rect).padding(-10)
      }
      .buttonStyle(.plain)
      .padding(4)
      .accessibilityLabel("Edit diagram")
      .accessibilityIdentifier("diagram edit")
    }
  }

  /// The place it will take, so that nothing moves when it comes.
  @ViewBuilder private var place: some View {
    let tile = RoundedRectangle(cornerRadius: Corner.row, style: .continuous).fill(Tone.muted)
    Group {
      if let size = DiagramPage.diagrams.size(source) {
        tile.aspectRatio(CGSize(width: size.width, height: size.height), contentMode: .fit)
          .frame(maxWidth: size.width)
      } else {
        tile.frame(height: CGFloat(min(60 + source.split(separator: "\n").count * 26, 420)))
      }
    }
    .accessibilityElement().accessibilityLabel("Diagram")
  }

  private func draw(_ theme: DiagramTheme) async {
    // A page that was gone is asked once more.
    for _ in 0..<2 {
      let answer = await DiagramPage.diagrams.draw(source, theme)
      if Task.isCancelled { return }
      switch answer {
      case .away: continue
      case .failed: return shown = .failed
      case .drawn(let png, let width, let height):
        // Unpacked beside the main thread.
        let image = await UIImage(data: png)?.byPreparingForDisplay()
        if Task.isCancelled { return }
        return shown = image.map { .picture(.init(image: $0, size: .init(width: width, height: height))) } ?? .failed
      }
    }
    shown = .failed
  }
}

struct DiagramPicture {
  let image: UIImage
  /// In points.
  let size: CGSize
}

extension DiagramTheme {
  /// The app's colours now; one that lets through is laid over the page's.
  init(_ scheme: ColorScheme) {
    let traits = UITraitCollection(userInterfaceStyle: scheme == .dark ? .dark : .light)
    func parts(_ color: Color) -> [CGFloat] {
      var (r, g, b, a) = (CGFloat(0), CGFloat(0), CGFloat(0), CGFloat(0))
      UIColor(color).resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: &a)
      return [r, g, b, a]
    }
    let page = parts(Tone.background)
    func hex(_ color: Color) -> String {
      let its = parts(color)
      let mixed = (0..<3).map { Int(((its[$0] * its[3] + page[$0] * (1 - its[3])) * 255).rounded()) }
      return "#" + mixed.map { String(format: "%02x", min(max($0, 0), 255)) }.joined()
    }
    self.init(
      dark: scheme == .dark, background: hex(Tone.background), foreground: hex(Tone.foreground),
      muted: hex(Tone.muted), mutedForeground: hex(Tone.mutedForeground), border: hex(Tone.border),
      card: hex(Tone.card))
  }
}

/// A diagram on its own, up to twice as large as it is, and larger between two fingers. It's never
/// written to a file, as iOS's own viewer would need.
private struct DiagramViewer: View {
  let picture: DiagramPicture
  let close: () -> Void

  var body: some View {
    NavigationStack {
      Zoomed(picture: picture)
        .ignoresSafeArea(edges: .bottom)
        .background(Tone.card)
        .navigationTitle("Diagram")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          ToolbarItem(placement: .topBarLeading) {
            Button("Done", action: close).accessibilityIdentifier("diagram done")
          }
        }
    }
    .tint(Tone.primaryText)
  }

  private struct Zoomed: UIViewRepresentable {
    let picture: DiagramPicture
    func makeUIView(context _: Context) -> ZoomView { ZoomView(picture) }
    func updateUIView(_: ZoomView, context _: Context) {}
  }
}

private final class ZoomView: UIScrollView, UIScrollViewDelegate {
  private let picture: UIImageView
  private let size: CGSize
  private var fitted = CGSize.zero

  init(_ its: DiagramPicture) {
    picture = UIImageView(image: its.image)
    size = its.size
    super.init(frame: .zero)
    delegate = self
    maximumZoomScale = 5
    showsHorizontalScrollIndicator = false
    showsVerticalScrollIndicator = false
    picture.isAccessibilityElement = true
    picture.accessibilityLabel = String(localized: "Diagram")
    picture.accessibilityTraits = .image
    picture.accessibilityIdentifier = "diagram alone"
    addSubview(picture)
    let twice = UITapGestureRecognizer(target: self, action: #selector(tapped))
    twice.numberOfTapsRequired = 2
    addGestureRecognizer(twice)
  }

  required init?(coder _: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    if bounds.size != fitted, bounds.width > 32, bounds.height > 32 {
      fitted = bounds.size
      zoomScale = 1
      let by = min((bounds.width - 32) / size.width, (bounds.height - 32) / size.height, 2)
      picture.frame = CGRect(x: 0, y: 0, width: size.width * by, height: size.height * by)
      contentSize = picture.frame.size
    }
    // In the middle while it's smaller than the screen.
    contentInset = UIEdgeInsets(
      top: max((bounds.height - contentSize.height) / 2, 0), left: max((bounds.width - contentSize.width) / 2, 0),
      bottom: 0, right: 0)
  }

  func viewForZooming(in _: UIScrollView) -> UIView? { picture }

  @objc private func tapped() { setZoomScale(zoomScale > 1 ? 1 : 2.5, animated: true) }
}
