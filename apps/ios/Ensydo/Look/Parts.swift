import EnsydoKit
import SwiftUI

// What every page is made of, measured on the Android app's pages (DESIGN.md).

extension Tone {
  static let pin = Color(light: 0xFF7F22FE, dark: 0xFFA684FF)
  static let star = Color(light: 0xFFE08A01, dark: 0xFFFFB02F)
  static let orange = Tints.color("orange")
  /// Behind a new task's "Add and start another", beside the solid ✓.
  static let again = Color(light: 0xFFD8E8FC, dark: 0xFF2C4361)

  /// A built-in view's icon wherever it's drawn in colour, by its key (`today`, `notes`…): the
  /// web's (kit.css `--view-*`). Grey for what has none.
  // @feature:views.sidebar
  static func view(_ key: String) -> Color {
    switch key {
    case "today": Tone.viewToday
    case "upcoming": Tone.viewUpcoming
    case "anytime": Tone.viewAnytime
    case "someday": Tone.viewSomeday
    case "assigned": Tone.viewAssigned
    case "notes": Tone.viewNotes
    default: Tone.mutedForeground
    }
  }

  /// A list's colour: the Inbox's blue, its own, or the text's without one.
  static func list(_ color: String?, inbox: Bool = false) -> Color {
    inbox ? Tone.inbox : color.map { Tints.color($0) } ?? Tone.foreground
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
  init(
    _ title: String, icon: Icon, iconColor: Color, color: Color, filled: Double = 0,
    hint: String? = nil
  ) {
    self.init(title: title, color: color, hint: hint) {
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
  init(list name: String, icon: ListIcon, color: Color, hint: String? = nil) {
    self.init(title: name, color: color, hint: hint) {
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

/// A page still waiting for its first data, never one that's really empty. Most are there at once
/// and never show it.
struct PageLoading: View {
  @State private var late = false

  var body: some View {
    ProgressView()
      .controlSize(.large)
      .opacity(late ? 1 : 0)
      .frame(maxWidth: .infinity)
      .padding(.top, 80)
      .accessibilityElement()
      .accessibilityLabel("Loading")
      .accessibilityIdentifier("page loading")
      .accessibilityHidden(!late)
      .pageRow()
      .task {
        try? await Task.sleep(for: .milliseconds(300))
        if !Task.isCancelled { late = true }
      }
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
  @ScaledMetric private var side: CGFloat

  init(icon: ListIcon?, color: String?, side: CGFloat = 20) {
    self.icon = icon
    self.color = color
    _side = ScaledMetric(wrappedValue: side, relativeTo: .body)
  }

  var body: some View {
    RoundedRectangle(cornerRadius: side * 0.3, style: .continuous)
      .fill(color.map { Tints.color($0) } ?? Tone.foreground.opacity(0.8))
      .frame(width: side, height: side)
      .overlay {
        ListIconView(
          icon: icon ?? .lucide("list"), color: color == nil ? Tone.background : .white,
          size: side * 0.6)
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

/// The user's own circle: as their profile has it, else their address's first letter; without an
/// account it's this phone.
struct OwnFace: View {
  /// Newer than Browse's, where a page has it.
  var avatar: Avatar?
  let size: CGFloat
  @Environment(Session.self) private var session

  var body: some View {
    if session.server != nil, let avatar = avatar ?? session.browse.shown.model?.me,
      avatar.picture != nil || !avatar.letters.isEmpty
    {
      Face(avatar: avatar, size: size)
    } else {
      Circle().fill(Tone.primary).frame(width: size, height: size)
        .overlay {
          if session.server == nil {
            Glyph(.phone, size * 0.45).foregroundStyle(Tone.primaryForeground)
          } else {
            Text(verbatim: (session.email?.prefix(1)).map { $0.uppercased() } ?? "?")
              .font(.system(size: size * 0.42, weight: .semibold))
              .foregroundStyle(Tone.primaryForeground)
          }
        }
        .accessibilityHidden(true)
    }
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
  /// Over the page, on iOS' own glass; before iOS 26 on its material. Not `interactive()` glass: on
  /// a busy phone that took the touch of about one tap in thirty from the button on it.
  @ViewBuilder func floating(in shape: some Shape = Capsule()) -> some View {
    if #available(iOS 26, *) {
      glassEffect(.regular, in: shape)
    } else {
      background(.regularMaterial, in: shape)
        .shadow(color: .black.opacity(0.14), radius: 14, y: 5)
    }
  }
}
