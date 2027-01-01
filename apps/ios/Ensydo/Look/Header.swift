import EnsydoKit
import SwiftUI

// A page's head: its name with its icon, large on the page itself. As the page is scrolled it goes
// along with the finger, smaller, into the bar between the buttons, and ends left aligned in line
// with them (TitleGlide). What's under it goes away with the page, or stays below the bar.

extension EnvironmentValues {
  /// The page is on the settings' grey ground.
  @Entry var grounded = false
  /// Opened as the first page of a sheet: there's no way back in the bar, only out of it.
  @Entry var leaves: (@MainActor () -> Void)?
  /// The first page beside Browse: there's nothing to go back to.
  @Entry var first = false
}

extension View {
  /// `root`: a tab's own page; one opened on another has the way back in its bar.
  /// `about`: under the name.
  /// `heading`: the page begins with one, which brings room of its own.
  /// `staying`: under the name, and below the bar while the page scrolls; `below` goes away.
  /// `finds`: Search is among the buttons.
  /// `fixed`: the page scrolls in a part of its own, so its name is in the bar from the start.
  func header(
    _ title: String, about: String? = nil, root: Bool = false, heading: Bool = false,
    fixed: Bool = false, finds: Bool = true, tools: (some View)?, staying: AnyView? = nil,
    below: AnyView? = nil, @ViewBuilder mark: () -> some View
  ) -> some View {
    modifier(
      Header(
        title: title, about: about.flatMap { $0.isEmpty ? nil : $0 }, root: root,
        heading: heading, fixed: fixed, finds: finds,
        tools: tools.map { AnyView($0.foregroundStyle(Tone.foreground)) }, kept: staying,
        below: below, mark: Header.some(mark())))
  }

  /// `looking`: the page has a search of its own, whose button turns into its field; nil until then.
  /// `leave`: the first page of a sheet, which goes with it.
  func header(
    _ title: String, looking: Binding<String?>, leave: (() -> Void)?,
    @ViewBuilder mark: () -> some View
  ) -> some View {
    modifier(
      Header(
        title: title, about: nil, root: leave != nil, heading: false, fixed: false, finds: false,
        tools: nil, kept: nil, below: nil, mark: Header.some(mark()), looking: looking,
        leave: leave))
  }

  func header(
    _ title: String, about: String? = nil, root: Bool = false, heading: Bool = false,
    finds: Bool = true, below: AnyView? = nil, @ViewBuilder mark: () -> some View
  ) -> some View {
    header(
      title, about: about, root: root, heading: heading, finds: finds, tools: EmptyView?.none,
      below: below, mark: mark)
  }
}

/// How far the page is scrolled, and how large the head's parts are. Only what moves reads it: a
/// page isn't drawn anew while it's scrolled.
@MainActor
@Observable
private final class Slide {
  /// Below 0 while it's pulled down past the top.
  var y: CGFloat = 0
  /// The name's row, higher where it takes two lines, and one line of it.
  var row: CGFloat = 44
  var line: CGFloat = 44
  /// The name with its icon on one line, however long.
  var name: CGFloat = 0
  var about: CGFloat = 0
  /// The buttons in the bar.
  var tools: CGFloat = 0
  /// What the window's own buttons take where the bar begins.
  var lead: CGFloat = 0

  /// From the bar's middle to where the page begins.
  static var rise: CGFloat {
    if #available(iOS 26, *) { 32 } else { 22 }
  }
  /// From the middle of the name's (first) line to the middle of the bar.
  var way: CGFloat { max(line, 44) / 2 + Self.rise }
}

private struct Header: ViewModifier {
  let title: String
  let about: String?
  let root: Bool
  let heading: Bool
  let fixed: Bool
  let finds: Bool
  let tools: AnyView?
  /// Under the name, and there while the page scrolls.
  let kept: AnyView?
  let below: AnyView?
  let mark: AnyView?
  var looking: Binding<String?>?
  var leave: (() -> Void)?
  @Environment(Ways.self) private var ways
  @Environment(\.grounded) private var grounded
  @Environment(\.leaves) private var leaves
  @Environment(\.first) private var first
  @Environment(\.paper) private var paper
  @Environment(\.side) private var around
  @State private var slide = Slide()

  static func some<Mark: View>(_ mark: Mark) -> AnyView? {
    Mark.self == EmptyView.self ? nil : AnyView(mark)
  }

  /// The search in place of the name.
  private var typing: Bool { looking?.wrappedValue != nil }
  private var solid: Bool { fixed || kept != nil || typing }
  private var buttons: Bool {
    finds || (looking != nil && !typing) || tools != nil || leave != nil || leaves != nil
  }
  /// Not on the settings', which are a sheet.
  private var side: CGFloat { fixed || grounded ? 0 : around }
  private var ground: Color { grounded ? Tone.ground : paper ?? Tone.background }

  func body(content: Content) -> some View {
    content
      .onScrollGeometryChange(for: CGFloat.self) { [grounded] in
        // The settings' pages load again when they're pulled down: there the name stays.
        min(max(grounded ? 0 : -300, $0.contentOffset.y + $0.contentInsets.top), 600)
      } action: {
        if !fixed { slide.y = $1 }
      }
      .safeAreaInset(edge: .top, spacing: 0) { parts }
      .modifier(Edge(hidden: solid))
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar(removing: .title)
      .toolbar {
        if buttons {
          ToolbarItem(placement: .topBarTrailing) {
            // One row of its own: the bar puts more room between some items than between others.
            HStack(spacing: 0) {
              if finds { search }
              if let looking, !typing { look(looking) }
              if let tools { HStack(spacing: 0) { tools } }
              if let leave = leave ?? leaves { done(leave) }
            }
            .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { slide.tools = $0 }
          }
        }
      }
  }

  private var parts: some View {
    VStack(alignment: .leading, spacing: 0) {
      if !fixed, !typing {
        Row(slide: slide)
        if let about {
          Text((try? AttributedString(markdown: about)) ?? AttributedString(about))
            .type(Typography.rowTitle).foregroundStyle(Tone.mutedForeground)
            .padding(.horizontal, 16)
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { slide.about = $0 }
            .modifier(Going(slide: slide))
        }
      }
      if let looking, looking.wrappedValue != nil {
        field(looking)
      } else if let kept {
        kept.modifier(Staying(slide: slide, fixed: fixed, about: about != nil, ground: ground)).zIndex(1)
      }
      VStack(alignment: .leading, spacing: 0) {
        if root, finds, !fixed { TopNotices() }
        if let below { below }
        Color.clear.frame(height: below == nil ? 6 : 0)
      }
      .modifier(Going(slide: slide))
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, side)
    // A heading comes with 32 points above it; here it needs no more than a row does.
    .padding(.bottom, heading ? -22 : 8)
    .coordinateSpace(.named(Going.space))
    .background(alignment: .top) {
      if !solid { Fade(slide: slide, ground: ground) }
    }
    .modifier(Lead(slide: slide, sheet: grounded || leave != nil || leaves != nil))
    .overlay(alignment: .top) {
      if !typing {
        Name(title: title, mark: mark, back: !root && leaves == nil && !first, fixed: fixed,
          buttons: buttons, side: side, slide: slide)
          .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
      }
    }
    .animation(.snappy, value: below == nil)
  }

  /// In the name's place, and there while what's found scrolls.
  private func field(_ looking: Binding<String?>) -> some View {
    HeaderField(
      "Search settings", icon: .search,
      text: Binding { looking.wrappedValue ?? "" } set: { looking.wrappedValue = $0 },
      id: "settings search", closes: "Cancel"
    ) { withAnimation(.snappy) { looking.wrappedValue = nil } }
    .background(ground.padding(.top, -200))
    .transition(.opacity)
  }

  private func done(_ leave: @escaping () -> Void) -> some View {
    Button(action: leave) {
      Text("Done").type(Typography.rowMedium).padding(.horizontal, 10)
        .frame(minWidth: 44, minHeight: 44).contentShape(.rect)
    }
    .buttonStyle(.plain).foregroundStyle(Tone.primaryText)
  }

  /// Turns into the field.
  private func look(_ looking: Binding<String?>) -> some View {
    Button { withAnimation(.snappy) { looking.wrappedValue = "" } } label: {
      Tool(.search)
    }
    .buttonStyle(.plain).foregroundStyle(Tone.foreground)
    .accessibilityLabel("Search settings")
    .accessibilityIdentifier("settings search")
  }

  private var search: some View {
    Button { ways.open(.search) } label: { Tool(.search) }
      .buttonStyle(.plain).foregroundStyle(Tone.foreground)
      .accessibilityLabel("Search")
      .accessibilityIdentifier("search")
  }
}

/// An iPad's window that isn't the whole screen has three buttons of its own in its corner, and the
/// bar's begin after them. A sheet has none, but round corners, which count here too.
private struct Lead: ViewModifier {
  let slide: Slide
  let sheet: Bool

  func body(content: Content) -> some View {
    if #available(iOS 26, *), UIDevice.current.userInterfaceIdiom == .pad, !sheet {
      content.background {
        // Up to the window's edge, where they are.
        Color.clear
          .onGeometryChange(for: CGFloat.self) {
            $0.containerCornerInsets.topLeading.width
          } action: {
            slide.lead = $0
          }
          .ignoresSafeArea(edges: .top)
      }
    } else {
      content
    }
  }
}

/// Room for the name, which is drawn over everything.
private struct Row: View {
  let slide: Slide
  var body: some View { Color.clear.frame(height: slide.row) }
}

/// The page's name on its way. Once for VoiceOver, wherever it is.
private struct Name: View {
  let title: String
  let mark: AnyView?
  let back: Bool
  let fixed: Bool
  let buttons: Bool
  /// What the page keeps free on each side.
  let side: CGFloat
  let slide: Slide
  @Environment(\.accessibilityReduceMotion) private var still
  @ScaledMetric(relativeTo: .title2) private var size = Typography.header.size

  var body: some View {
    GeometryReader { room in
      let page = room.size.width
      let start = 16 + side
      // The glass is a bit wider than what's on it. With room on the sides the buttons stand there.
      let tools = buttons ? max(max(slide.tools, 44) + 12 - side, 0) : 0
      let glide = TitleGlide(
        way: slide.way, back: back && side < 52 + slide.lead, size: size,
        small: min(size * 0.53, 22), side: start, lead: slide.lead)
      let most = min(glide.room(in: page, tools: tools), page - 2 * start)
      let cut = slide.name > most
      let inBar = min(slide.name, most)
      let out = cut && glide.whole
      ZStack(alignment: .topLeading) {
        if fixed {
          line(most, at: glide.at(glide.way))
        } else if still {
          // It doesn't fly: the one goes away with the page, the other comes.
          let there = slide.y > glide.way * 0.6
          Group {
            full(page - 2 * start, at: .init(x: start, y: -slide.y, scale: 1))
              .opacity(there ? 0 : 1).accessibilityHidden(there)
            line(most, at: glide.at(glide.way))
              .opacity(there && !out ? 1 : 0).accessibilityHidden(!there)
          }
          .animation(.easeOut(duration: Seconds.fade), value: there)
        } else {
          let spot = glide.at(slide.y, width: inBar, in: page, tools: tools)
          let shown = glide.inFull(slide.y)
          line(most, at: spot)
            .opacity(out ? 0 : cut ? shown.short : 1).accessibilityHidden(cut && shown.long > 0)
          if cut {
            full(page - 2 * start, at: spot)
              .opacity(shown.long).accessibilityHidden(shown.long == 0)
          }
        }
      }
      .onChange(of: cut || still, initial: true) { if !$1 { slide.row = max(slide.line, 44) } }
      .onChange(of: slide.line) { if !cut, !still { slide.row = max($1, 44) } }
    }
    .background(alignment: .topLeading) {
      name.fixedSize().hidden().accessibilityHidden(true)
        .onGeometryChange(for: CGSize.self) { $0.size } action: {
          slide.name = $0.width.rounded(.up)
          slide.line = $0.height
        }
    }
    .allowsHitTesting(false)
  }

  private var words: some View {
    Text(title).type(Typography.header).foregroundStyle(Tone.foreground)
  }

  private var name: some View {
    HStack(spacing: 10) {
      if let mark { mark }
      words
    }
    .lineLimit(1)
  }

  /// One heading for VoiceOver, the icon in it: hidden on its own it still came up, since the
  /// `accessibilityHidden` around the name, when it's false, shows what's hidden inside.
  private func heading(_ name: some View) -> some View {
    name
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(Text(verbatim: title))
      .accessibilityAddTraits([.isStaticText, .isHeader])
      .accessibilityIdentifier("page title")
  }

  /// On one line, as it is in the bar.
  private func line(_ width: CGFloat, at spot: TitleGlide.Spot) -> some View {
    heading(name)
      .frame(minHeight: 44)
      .frame(maxWidth: max(width, 0), alignment: .leading)
      .modifier(Placed(spot: spot, line: max(slide.line, 44)))
  }

  /// As it is on the page: all of it, on two lines at most, the first where the short one's is.
  private func full(_ width: CGFloat, at spot: TitleGlide.Spot) -> some View {
    heading(
      HStack(alignment: .top, spacing: 10) {
        if let mark { mark.frame(height: slide.line) }
        words.lineLimit(2).fixedSize(horizontal: false, vertical: true)
      }
    )
    .padding(.vertical, max(44 - slide.line, 0) / 2)
    .frame(maxWidth: max(width, 0), alignment: .leading)
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { slide.row = $0 }
    .modifier(Placed(spot: spot, line: max(slide.line, 44)))
  }

  /// Smaller towards the middle of its first line's beginning.
  private struct Placed: ViewModifier {
    let spot: TitleGlide.Spot
    let line: CGFloat

    func body(content: Content) -> some View {
      content
        .scaleEffect(spot.scale, anchor: .topLeading)
        .offset(x: spot.x, y: spot.y + line / 2 * (1 - spot.scale))
    }
  }
}

/// Goes away with the page, softly under the bar.
private struct Going: ViewModifier {
  nonisolated static let space = "head"
  let slide: Slide
  /// Where it begins below the bar.
  @State private var top: CGFloat = 0

  func body(content: Content) -> some View {
    content
      .offset(y: -slide.y)
      .mask(alignment: .top) {
        VStack(spacing: 0) {
          LinearGradient(colors: [.clear, .black], startPoint: .top, endPoint: .bottom)
            .frame(height: 16)
          Color.black.frame(height: 4000)
        }
        .padding(.top, -top)
      }
      .onGeometryChange(for: CGFloat.self) { $0.frame(in: .named(Self.space)).minY } action: {
        top = $0
      }
  }
}

/// Goes along up to the bar and stays below it; the page goes away under it.
private struct Staying: ViewModifier {
  let slide: Slide
  /// The name is in the bar already.
  let fixed: Bool
  let about: Bool
  let ground: Color

  func body(content: Content) -> some View {
    let way = fixed ? 0 : slide.row + (about ? slide.about : 0)
    content
      .background { ground }
      .background(alignment: .bottom) {
        if slide.y >= way { ground.padding(.top, -200) }
      }
      .offset(y: -min(slide.y, way))
  }
}

/// What goes away under the bar gets soft there: around its buttons iOS 26 does that itself.
private struct Edge: ViewModifier {
  /// Under a part that stays it's gone already.
  let hidden: Bool

  func body(content: Content) -> some View {
    if #available(iOS 26, *) {
      content.scrollEdgeEffectStyle(.soft, for: .top).scrollEdgeEffectHidden(hidden, for: .top)
    } else {
      content
        .toolbarBackgroundVisibility(.hidden, for: .navigationBar)
        // Only the arrow, no words beside it.
        .toolbarRole(.editor)
    }
  }
}

/// The page's ground behind the name in the bar, softly ending below it. The system's effect is too
/// pale there, and late: words went by under the name as dark as the name.
private struct Fade: View {
  let slide: Slide
  let ground: Color

  var body: some View {
    // Nothing gets there before the name does.
    let there = min(max((slide.y - slide.way + 16) / 16, 0), 1)
    VStack(spacing: 0) {
      ground.frame(height: 200)
      LinearGradient(
        colors: [ground, ground.opacity(0)], startPoint: .top, endPoint: .bottom
      )
      .frame(height: 26)
    }
    .offset(y: 12 - Slide.rise - 200)
    .opacity(there * 0.94)
    .allowsHitTesting(false)
    .accessibilityHidden(true)
  }
}

/// Words to look for, typed in a page's head. The keyboard is there with it.
struct HeaderField: View {
  let name: LocalizedStringKey
  let icon: Icon
  @Binding var text: String
  let id: String
  /// What × is called.
  let closes: LocalizedStringKey
  let close: () -> Void
  @FocusState private var typing: Bool
  @Environment(\.grounded) private var grounded

  init(
    _ name: LocalizedStringKey, icon: Icon, text: Binding<String>, id: String,
    closes: LocalizedStringKey, close: @escaping () -> Void
  ) {
    self.name = name
    self.icon = icon
    _text = text
    self.id = id
    self.closes = closes
    self.close = close
  }

  var body: some View {
    HStack(spacing: 4) {
      Glyph(icon, 18).foregroundStyle(Tone.mutedForeground).accessibilityHidden(true)
      TextField(name, text: $text)
        .type(Typography.row).foregroundStyle(Tone.foreground)
        .focused($typing)
        .submitLabel(.search)
        .autocorrectionDisabled()
        .padding(.leading, 6)
        .accessibilityIdentifier(id + " field")
        .onAppear { typing = true }
        .task {
          // Opened from a menu, which has to be gone first.
          try? await Task.sleep(for: .milliseconds(450))
          if !Task.isCancelled { typing = true }
        }
      Button(action: close) { Tool(.close) }
        .buttonStyle(.plain).foregroundStyle(Tone.mutedForeground)
        .accessibilityLabel(closes)
        .accessibilityIdentifier(id + " close")
    }
    .padding(.leading, 16)
    .padding(.trailing, 2)
    .frame(minHeight: 44)
    .background(grounded ? Tone.cardsCard : Tone.fillQuiet, in: .capsule)
    .padding(.horizontal, 16)
  }
}
