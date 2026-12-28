import EnsydoKit
import SwiftUI

// A page's head (Android's SunkHeader): its name on a ground a little darker than the page, which
// starts below it with round corners. What's under the name goes away as the page is scrolled.

extension Tone {
  /// Behind a page's name.
  static let sunk = Color(light: 0xFFEEEEEE, dark: 0xFF19191B)
}

extension View {
  /// `root`: a tab's own page, whose name stays, with its buttons beside it. A page opened on
  /// another has them in iOS' bar, and its name goes there once it's scrolled away.
  /// `heading`: the page begins with one, which brings room of its own.
  /// `staying`: under the name, and there while the page scrolls; `below` goes away with it.
  /// `finds`: Search is among the buttons.
  /// `fixed`: nothing slides away under it; the page scrolls in a part of its own.
  func header(
    _ title: String, about: String? = nil, root: Bool = false, heading: Bool = false,
    fixed: Bool = false, finds: Bool = true, tools: (some View)?, staying: AnyView? = nil, below: AnyView? = nil,
    @ViewBuilder mark: () -> some View
  ) -> some View {
    modifier(
      Header(
        title: title, about: about, root: root, heading: heading, fixed: fixed, finds: finds,
        tools: tools.map { AnyView($0.foregroundStyle(Tone.foreground)) }, kept: staying,
        below: below,
        mark: AnyView(mark())))
  }

  /// `looking`: the page has a search of its own, whose button turns into its field; nil until then.
  /// `leave`: the first page of a sheet, which goes with it: name and buttons are in one row.
  func header(
    _ title: String, looking: Binding<String?>, leave: (() -> Void)?,
    @ViewBuilder mark: () -> some View
  ) -> some View {
    modifier(
      Header(
        title: title, about: nil, root: leave != nil, heading: false, fixed: false, finds: false,
        tools: leave.map { AnyView(SheetDone(leave: $0)) }, kept: nil, below: nil,
        mark: AnyView(mark()), looking: looking))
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

/// Beside the name of a sheet's first page.
private struct SheetDone: View {
  let leave: () -> Void

  var body: some View {
    Button(action: leave) {
      Text("Done").type(Typography.rowMedium).foregroundStyle(Tone.primaryText)
        .padding(.leading, 6).padding(.trailing, 14)
        .frame(minHeight: 44)
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }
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
  let mark: AnyView
  var looking: Binding<String?>?
  @Environment(Ways.self) private var ways
  @State private var scrolled: CGFloat = 0
  /// How high the part is that goes away.
  @State private var extra: CGFloat = 0

  /// The first page of a sheet, with its name in the row of its buttons.
  private var sheet: Bool { root && looking != nil }

  private var slid: CGFloat { fixed ? 0 : min(scrolled, extra) }

  func body(content: Content) -> some View {
    content
      .onScrollGeometryChange(for: CGFloat.self) {
        min(max(0, $0.contentOffset.y + $0.contentInsets.top), 400)
      } action: {
        scrolled = $1
      }
      .safeAreaInset(edge: .top, spacing: 0) {
        VStack(spacing: 0) {
          VStack(spacing: 0) {
            staying
            if let kept { kept }
          }
          .background(Tone.sunk, ignoresSafeAreaEdges: .top)
          .zIndex(1)
          going
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { extra = $0 }
            .offset(y: -slid)
        }
        .background {
          Ground().fill(Tone.sunk)
            .padding(.bottom, -Corner.island)
            .offset(y: -slid)
            .ignoresSafeArea(edges: .top)
        }
        // A heading comes with 32 points above it; here it needs no more than a row does.
        .padding(.bottom, heading ? -18 : 14)
        .animation(.snappy, value: below == nil)
      }
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        if !root {
          ToolbarItem(placement: .principal) {
            Text(title).font(.headline).lineLimit(1)
              .opacity(scrolled > 40 ? 1 : 0)
              .animation(.easeOut(duration: Seconds.fade), value: scrolled > 40)
              .accessibilityHidden(true)
          }
          if finds || tools != nil || (looking != nil && looking?.wrappedValue == nil) {
            ToolbarItem(placement: .topBarTrailing) {
              HStack(spacing: 0) {
                if finds { search.foregroundStyle(Tone.foreground) }
                if let looking, looking.wrappedValue == nil { look(looking) }
                if let tools { tools }
              }
            }
          }
        }
      }
      .toolbarVisibility(root ? .hidden : .automatic, for: .navigationBar)
      .toolbarBackgroundVisibility(.hidden, for: .navigationBar)
      .modifier(SharpTop())
  }

  /// Over what slides away under it, up to the screen's edge.
  @ViewBuilder private var staying: some View {
    Group {
      if let looking, looking.wrappedValue != nil {
        field(looking).padding(.top, sheet ? 16 : 0)
      } else if root {
        HStack(spacing: 8) {
          name
          Spacer(minLength: 0)
          HStack(spacing: 0) {
            if let looking { look(looking) } else { search }
            if let tools { tools }
          }
          .foregroundStyle(Tone.foreground)
          .padding(.horizontal, 2)
          .floating()
        }
        .padding(.leading, 16)
        .padding(.trailing, 12)
        // Below the handle a sheet is drawn by.
        .padding(.top, sheet ? 16 : 8)
      } else {
        Color.clear.frame(height: 1)
      }
    }
    .frame(maxWidth: .infinity)
  }

  /// In the name's place, and there while what's found scrolls.
  private func field(_ looking: Binding<String?>) -> some View {
    HeaderField(
      "Search settings", icon: .search,
      text: Binding { looking.wrappedValue ?? "" } set: { looking.wrappedValue = $0 },
      id: "settings search", closes: "Cancel"
    ) { withAnimation(.snappy) { looking.wrappedValue = nil } }
    .padding(.bottom, 2)
    .transition(.opacity)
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
      .buttonStyle(.plain)
      .accessibilityLabel("Search")
      .accessibilityIdentifier("search")
  }

  private var going: some View {
    VStack(alignment: .leading, spacing: 0) {
      if !root, looking?.wrappedValue == nil {
        name.padding(.leading, 16).padding(.trailing, 12)
      }
      if let about, !about.isEmpty {
        Text((try? AttributedString(markdown: about)) ?? AttributedString(about))
          .type(Typography.body).foregroundStyle(Tone.mutedForeground)
          .padding(.leading, 56).padding(.trailing, 16)
      }
      if root, !sheet, !fixed { TopNotices() }
      if let below { below }
      Color.clear.frame(height: below == nil ? 14 : 2)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private var name: some View {
    HStack(spacing: 10) {
      mark
      // A long one gets smaller letters before it's cut off.
      Text(title).type(Typography.header).foregroundStyle(Tone.foreground)
        .lineLimit(1).minimumScaleFactor(0.6)
        .accessibilityAddTraits(.isHeader)
    }
    .frame(minHeight: 44)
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
    .background(Tone.cardsCard, in: .capsule)
    .padding(.horizontal, 12)
  }
}

/// The page is cut off by the ground: iOS 26 doesn't blur it there as well.
private struct SharpTop: ViewModifier {
  func body(content: Content) -> some View {
    if #available(iOS 26, *) {
      content.scrollEdgeEffectHidden(true, for: .top)
    } else {
      content
    }
  }
}

/// The ground with the page's round top corners cut out of its last points.
private struct Ground: Shape {
  nonisolated func path(in r: CGRect) -> Path {
    let corner: CGFloat = 26
    return Path { p in
      p.move(to: CGPoint(x: r.minX, y: r.minY))
      p.addLine(to: CGPoint(x: r.maxX, y: r.minY))
      p.addLine(to: CGPoint(x: r.maxX, y: r.maxY))
      p.addArc(
        center: CGPoint(x: r.maxX - corner, y: r.maxY), radius: corner, startAngle: .degrees(0),
        endAngle: .degrees(-90), clockwise: true)
      p.addLine(to: CGPoint(x: r.minX + corner, y: r.maxY - corner))
      p.addArc(
        center: CGPoint(x: r.minX + corner, y: r.maxY), radius: corner, startAngle: .degrees(-90),
        endAngle: .degrees(-180), clockwise: true)
      p.closeSubpath()
    }
  }
}
