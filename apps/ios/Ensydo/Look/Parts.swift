import EnsydoKit
import SwiftUI

// What every page is made of, measured on the Android app's pages (DESIGN.md).

extension Tone {
  static let pin = Color(light: 0xFF7F22FE, dark: 0xFFA684FF)
  static let orange = Tints.color("orange")
  static let red = Tints.color("red")

  /// A list's colour: the Inbox's blue, its own, or the text's without one.
  static func list(_ color: String?, inbox: Bool = false) -> Color {
    inbox ? Tone.inbox : color.map { Tints.color($0) } ?? Tone.foreground
  }
}

/// A page's first row: its icon and name, and a line about it. It scrolls away with the page; the
/// name then stands small in the bar (`titled`).
struct PageTitle<Mark: View>: View {
  let title: String
  var about: String?
  /// Less under a bar with buttons, which has air of its own.
  var top: CGFloat = 12
  /// Its buttons, at the end of the line.
  var tools: AnyView?
  @ViewBuilder let mark: Mark

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 8) {
        mark
        Text(title).type(Typography.title).foregroundStyle(Tone.foreground).lineLimit(2)
          .accessibilityAddTraits(.isHeader)
        if let tools {
          Spacer(minLength: 0)
          tools
        }
      }
      .frame(minHeight: 44)
      if let about, !about.isEmpty {
        Text((try? AttributedString(markdown: about)) ?? AttributedString(about))
          .type(Typography.xs).foregroundStyle(Tone.mutedForeground)
          .padding(.leading, 32)
          .padding(.top, -6)
      }
    }
    .padding(.top, top)
    .padding(.bottom, 8)
    .padding(.horizontal, 16)
    .pageRow()
  }
}

extension PageTitle where Mark == AnyView {
  init(
    _ title: String, about: String? = nil, icon: Icon, color: Color, tools: AnyView? = nil
  ) {
    self.init(title: title, about: about, tools: tools) { AnyView(Glyph(icon, 24).foregroundStyle(color)) }
  }
}

extension View {
  /// The page's name small in the bar, there once its title row has scrolled under it. A tab's
  /// `root` page has no buttons for a bar, so its bar only comes with the name.
  func titled(_ title: String, root: Bool = false) -> some View {
    modifier(Titled(title: title, root: root))
  }
}

private struct Titled: ViewModifier {
  let title: String
  let root: Bool
  @State private var under = false

  func body(content: Content) -> some View {
    content
      .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y + $0.contentInsets.top > 44 } action: {
        under = $1
      }
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { ToolbarItem(placement: .principal) { name } }
      .toolbarVisibility(root ? .hidden : .automatic, for: .navigationBar)
      .overlay(alignment: .top) {
        if root {
          name.frame(maxWidth: .infinity).padding(.vertical, 10)
            .background(.bar, ignoresSafeAreaEdges: .top)
            .opacity(under ? 1 : 0)
            .allowsHitTesting(false)
        }
      }
      .animation(.easeOut(duration: Seconds.fade), value: under)
  }

  private var name: some View {
    Text(title).font(.headline).lineLimit(1).opacity(under ? 1 : 0).accessibilityHidden(true)
  }
}

/// A heading between rows. It scrolls along, no sticky bar and no line under it.
extension EnvironmentValues {
  /// What VoiceOver says of a heading besides its name: whether its part is folded.
  @Entry var headingState = ""
}

struct Heading<Mark: View, End: View>: View {
  @Environment(\.headingState) private var state
  let title: String
  var color: Color = Tone.foreground
  /// Said quietly after the name: a day's date, how many there are.
  var hint: String?
  @ViewBuilder var mark: Mark
  @ViewBuilder var end: End

  var body: some View {
    HStack(spacing: 6) {
      mark
      HStack(alignment: .firstTextBaseline, spacing: 6) {
        Text(title).type(Typography.listSection).foregroundStyle(color).lineLimit(1)
        if let hint {
          Text(hint).type(Typography.xs).foregroundStyle(Tone.subtleForeground).lineLimit(1)
        }
      }
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isHeader)
      .accessibilityValue(state)
      Spacer(minLength: 8)
      end
    }
    .frame(minHeight: 40)
    .padding(.top, 32)
    .padding(.horizontal, 16)
    .pageRow()
  }
}

extension Heading where Mark == EmptyView, End == EmptyView {
  init(_ title: String, color: Color = Tone.foreground, hint: String? = nil) {
    self.init(title: title, color: color, hint: hint) {
      EmptyView()
    } end: {
      EmptyView()
    }
  }
}

extension Heading where Mark == Coloured<Glyph>, End == EmptyView {
  init(_ title: String, icon: Icon, iconColor: Color, color: Color, filled: Double = 0) {
    self.init(title: title, color: color) {
      Coloured(content: Glyph(icon, 18, filled: filled), color: iconColor)
    } end: {
      EmptyView()
    }
  }
}

struct PinnedHeading: View {
  var body: some View {
    Heading(
      String(localized: "Pinned"), icon: .pin, iconColor: Tone.pin, color: Tone.pin, filled: 0.25)
  }
}

extension Heading where Mark == ListIconView, End == EmptyView {
  /// A list's heading, in its colour.
  init(list name: String, icon: ListIcon, color: Color) {
    self.init(title: name, color: color) {
      ListIconView(icon: icon, color: color, size: 18)
    } end: {
      EmptyView()
    }
  }
}

struct Coloured<Content: View>: View {
  let content: Content
  let color: Color
  var body: some View { content.foregroundStyle(color) }
}

/// What a page without tasks says.
struct EmptyPage: View {
  let title: LocalizedStringResource
  var text: LocalizedStringResource?

  var body: some View {
    VStack(spacing: 12) {
      Text(title).type(Typography.rowSemibold).foregroundStyle(Tone.foreground)
      if let text { Text(text).type(Typography.body).foregroundStyle(Tone.mutedForeground) }
    }
    .multilineTextAlignment(.center)
    .frame(maxWidth: .infinity)
    .padding(.horizontal, 24)
    .padding(.top, 80)
    .accessibilityElement(children: .combine)
    .pageRow()
  }
}

/// How much of a task is done, as a ring that fills clockwise.
struct ProgressRing: View {
  let progress: TaskRow.Progress
  var size: CGFloat = 12
  @ScaledMetric(relativeTo: .footnote) private var scale = 1.0

  var body: some View {
    let side = size * scale
    let line = side * 2.4 / 18
    ZStack {
      Circle().stroke(lineWidth: line).opacity(0.25)
      Circle().trim(from: 0, to: CGFloat(progress.done) / CGFloat(max(progress.total, 1)))
        .stroke(style: .init(lineWidth: line, lineCap: .round))
        .rotationEffect(.degrees(-90))
    }
    .frame(width: side * 14 / 18, height: side * 14 / 18)
    .frame(width: side, height: side)
    .accessibilityHidden(true)
  }
}

/// An area's mark: its icon on a small tile in its colour.
struct AreaMark: View {
  let icon: ListIcon?
  let color: String?
  @ScaledMetric(relativeTo: .body) private var side = 20.0

  var body: some View {
    RoundedRectangle(cornerRadius: side * 0.3, style: .continuous)
      .fill(color.map { Tints.color($0) } ?? Tone.foreground.opacity(0.8))
      .frame(width: side, height: side)
      .overlay {
        ListIconView(
          icon: icon ?? .lucide("list"), color: color == nil ? Tone.background : .white, size: 12)
      }
      .accessibilityHidden(true)
  }
}

/// A person: their picture, else their letters on their colour.
struct Face: View {
  let avatar: Avatar?
  var size: CGFloat = 28

  /// Avatars are `data:` URLs, so nothing is fetched to show one.
  private var picture: UIImage? {
    guard let at = avatar?.picture, let comma = at.firstIndex(of: ","), at.hasPrefix("data:") else {
      return nil
    }
    return Data(base64Encoded: String(at[at.index(after: comma)...])).flatMap(UIImage.init)
  }

  var body: some View {
    Group {
      if let picture {
        Image(uiImage: picture).resizable().scaledToFill()
      } else if let avatar, !avatar.letters.isEmpty {
        Tints.color(avatar.color).overlay {
          Text(avatar.letters).font(.system(size: size * 0.42, weight: .semibold))
            .foregroundStyle(.white)
        }
      } else {
        Tone.fillQuiet.overlay {
          Glyph(.person, size * 0.57).foregroundStyle(Tone.mutedForeground)
        }
      }
    }
    .frame(width: size, height: size)
    .clipShape(.circle)
    .accessibilityHidden(true)
  }
}

/// Keeps what's in it at its own width, up to `width`; then it's cut off with an ellipsis.
struct AtMost: Layout {
  let width: CGFloat

  nonisolated private func fit(_ proposal: ProposedViewSize) -> ProposedViewSize {
    .init(width: min(proposal.width ?? width, width), height: proposal.height)
  }
  nonisolated func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ())
    -> CGSize
  {
    subviews.first?.sizeThatFits(fit(proposal)) ?? .zero
  }
  nonisolated func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    // What was offered, not what it took: its own width, rounded, would cut its last letters.
    subviews.first?.place(at: bounds.origin, proposal: fit(proposal))
  }
}

/// Side by side, each at its own width. On a line that's too short those with a layout priority
/// below 0 get narrower, the widest first, as far as they can; then the others too. An `HStack`
/// shares the width out evenly and cuts a name that would have fitted.
struct Line: Layout {
  let spacing: CGFloat

  /// Each one's size, and whether it had to get narrower than it is.
  nonisolated private func sizes(_ width: CGFloat?, _ subviews: Subviews) -> [(size: CGSize, cut: Bool)] {
    var all = subviews.map { (size: $0.sizeThatFits(.unspecified), cut: false) }
    let gaps = spacing * CGFloat(max(0, all.count - 1))
    var over = all.reduce(gaps) { $0 + $1.size.width } - (width ?? .infinity)
    if over <= 0.5 { return all }
    // An icon beside a name stays whole.
    let least = subviews.map { $0.sizeThatFits(.init(width: 0, height: nil)).width }
    for first in [true, false] {
      while over > 0.5,
        let i = subviews.indices
          .filter({ (subviews[$0].priority < 0) == first && all[$0].size.width > least[$0] })
          .max(by: { all[$0].size.width < all[$1].size.width })
      {
        // A little at a time, so long names end up about equally long.
        let widest = all[i].size.width
        let take = min(over, widest - least[i], 4)
        all[i] = (CGSize(width: widest - take, height: all[i].size.height), true)
        over -= take
      }
    }
    return all
  }

  nonisolated func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ())
    -> CGSize
  {
    let all = sizes(proposal.width, subviews)
    return CGSize(
      width: all.reduce(spacing * CGFloat(max(0, all.count - 1))) { $0 + $1.size.width },
      height: all.map(\.size.height).max() ?? 0)
  }

  nonisolated func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    var x = bounds.minX
    for (view, one) in zip(subviews, sizes(bounds.width, subviews)) {
      view.place(
        at: CGPoint(x: x, y: bounds.midY), anchor: .leading,
        proposal: one.cut ? .init(one.size) : .unspecified)
      x += one.size.width + spacing
    }
  }
}

/// Chips side by side, on as many lines as they need.
struct Flow: Layout {
  let spacing: CGFloat

  nonisolated func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ())
    -> CGSize
  {
    let places = place(subviews, width: proposal.width ?? .infinity)
    return CGSize(
      width: proposal.width ?? places.map(\.maxX).max() ?? 0, height: places.map(\.maxY).max() ?? 0)
  }

  nonisolated func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    for (view, at) in zip(subviews, place(subviews, width: bounds.width)) {
      view.place(
        at: CGPoint(x: bounds.minX + at.minX, y: bounds.minY + at.minY), proposal: .init(at.size))
    }
  }

  nonisolated private func place(_ subviews: Subviews, width: CGFloat) -> [CGRect] {
    var (x, y, line) = (CGFloat(0), CGFloat(0), CGFloat(0))
    return subviews.map { view in
      var size = view.sizeThatFits(.unspecified)
      size.width = min(size.width, width)
      if x > 0, x + size.width > width {
        x = 0
        y += line + spacing
        line = 0
      }
      defer {
        x += size.width + spacing
        line = max(line, size.height)
      }
      return CGRect(origin: CGPoint(x: x, y: y), size: size)
    }
  }
}

extension View {
  /// A row on Ensydo's page: no lines between rows, the page's own colour behind. What's in it
  /// brings its own distance from the sides.
  func pageRow() -> some View {
    listRowSeparator(.hidden)
      .listRowBackground(Color.clear)
      .listRowInsets(.init())
  }

  /// A page of rows.
  func page() -> some View {
    listStyle(.plain)
      .scrollContentBackground(.hidden)
      .background(Tone.background)
      .environment(\.defaultMinListRowHeight, 1)
  }
}

extension View {
  /// Over the page, on iOS' own glass; before iOS 26 on its material.
  @ViewBuilder func floating(in shape: some Shape = Capsule()) -> some View {
    if #available(iOS 26, *) {
      glassEffect(.regular.interactive(), in: shape)
    } else {
      background(.regularMaterial, in: shape)
        .shadow(color: .black.opacity(0.14), radius: 14, y: 5)
    }
  }
}
