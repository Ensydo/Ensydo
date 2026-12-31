import SwiftUI
import UIKit

// What the sheets of rows to pick are made of: a title, and white rows joined into groups on grey
// (Android's PickRows.kt).

/// Rows that belong together, joined into one rounded group, a sliver of the ground between them.
struct PickGroup<Rows: View>: View {
  @ViewBuilder let rows: Rows

  var body: some View {
    VStack(spacing: 2) { rows }
      .clipShape(.rect(cornerRadius: Corner.card, style: .continuous))
  }
}

extension View {
  /// One of a group's surfaces.
  func pickSurface(_ fill: Color = Tone.cardsCard) -> some View {
    background(fill, in: .rect(cornerRadius: Corner.segment, style: .continuous))
  }
}

/// A row to pick, or one that opens a page.
struct PickRow: View {
  let name: Text
  var icon: Icon?
  /// A dot in this colour in the icon's place (a tag's).
  var dot: Color?
  /// A quieter line under the name.
  var note: String?
  /// The note is a day gone by.
  var late = false
  /// What's set, at its end.
  var value: String?
  /// The one chosen, or on.
  var checked = false
  /// Left out: struck through.
  var out = false
  /// How many tasks have it.
  var count: Int?
  /// How many of those selected have it, where not all do.
  var some: String?
  /// It opens a page.
  var opens = false
  /// It pulls the sheet up.
  var up = false
  /// What was typed reads as this: in the accent colour, and as tall as the quick days it stands for.
  var lit = false
  let id: String
  let tap: () -> Void
  @Environment(\.isEnabled) private var enabled
  @Environment(\.dynamicTypeSize) private var size

  init(
    _ name: LocalizedStringKey, _ icon: Icon? = nil, note: String? = nil, value: String? = nil,
    checked: Bool = false, opens: Bool = false, up: Bool = false, id: String,
    tap: @escaping () -> Void
  ) {
    self.name = Text(name)
    self.icon = icon
    self.note = note
    self.value = value
    self.checked = checked
    self.opens = opens
    self.up = up
    self.id = id
    self.tap = tap
  }

  init(
    verbatim name: String, _ icon: Icon? = nil, dot: Color? = nil, note: String? = nil,
    late: Bool = false, value: String? = nil, checked: Bool = false, out: Bool = false, count: Int? = nil,
    some: String? = nil, lit: Bool = false, id: String,
    tap: @escaping () -> Void
  ) {
    self.name = Text(verbatim: name)
    self.icon = icon
    self.dot = dot
    self.note = note
    self.late = late
    self.value = value
    self.checked = checked
    self.out = out
    self.count = count
    self.some = some
    self.lit = lit
    self.id = id
    self.tap = tap
  }

  var body: some View {
    // In large text there's no room for the value beside the name.
    let narrow = size.isAccessibilitySize
    Button(action: tap) {
      HStack(spacing: 14) {
        if let icon {
          Glyph(icon, 20).foregroundStyle(lit ? Tone.primaryText : Tone.mutedForeground).frame(width: 22)
        } else if let dot {
          Circle().fill(dot).frame(width: 10, height: 10).frame(width: 22)
        }
        VStack(alignment: .leading, spacing: 0) {
          name.strikethrough(out).type(Typography.rowTitle)
            .foregroundStyle(out ? Tone.mutedForeground : lit ? Tone.primaryText : Tone.foreground)
          if narrow, let value { quiet(value, Typography.body) }
          if let note { quiet(note, Typography.rowMeta, late ? Tone.destructive : nil) }
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        if !narrow, let value {
          quiet(value, Typography.body).lineLimit(2).multilineTextAlignment(.trailing)
        }
        if let some { quiet(some, Typography.rowMeta).monospacedDigit() }
        if let count { quiet("\(count)", Typography.body).monospacedDigit() }
        if checked { Glyph(.check, 20).foregroundStyle(Tone.primaryText) }
        if out { Glyph(.none, 20).foregroundStyle(Tone.mutedForeground) }
        // The counts stay in line, ticked or not.
        if count != nil, !checked, !out { Color.clear.frame(width: 20, height: 1) }
        if opens { Glyph(.chevronRight, 18).foregroundStyle(Tone.mutedForeground) }
        if up { Glyph(.chevronUp, 18).foregroundStyle(Tone.mutedForeground) }
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 6)
      .frame(minHeight: lit ? 56 : 52)
      .opacity(enabled ? 1 : 0.38)
      .contentShape(.rect)
    }
    .buttonStyle(PickPress())
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(out ? Text("Not \(name)") : name)
    .accessibilityValue([value, note, count.map { "\($0)" }, some].compactMap { $0 }.joined(separator: ", "))
    .accessibilityAddTraits(checked ? [.isButton, .isSelected] : .isButton)
    .accessibilityIdentifier(id)
  }

  private func quiet(_ words: String, _ style: TypeStyle, _ ink: Color? = nil) -> some View {
    Text(verbatim: words).type(style).foregroundStyle(ink ?? Tone.mutedForeground)
  }
}

/// A row's own white, darker while a finger is on it.
struct PickPress: ButtonStyle {
  var fill = Tone.cardsCard

  func makeBody(configuration: Configuration) -> some View {
    configuration.label
      .overlay(configuration.isPressed ? Tone.fillQuiet : .clear)
      .pickSurface(fill)
  }
}

/// A sheet's title at its left, as Android has it; what ends it may stand at the right.
struct SheetTitle<End: View>: View {
  let name: Text
  @ViewBuilder let end: End

  init(_ name: LocalizedStringKey, @ViewBuilder end: () -> End) {
    self.name = Text(name)
    self.end = end()
  }

  var body: some View {
    HStack(spacing: 12) {
      name.type(Typography.section).foregroundStyle(Tone.foreground)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("sheet title")
      Spacer(minLength: 0)
      end
    }
    .padding(.horizontal, 20)
    .padding(.top, 20)
    .frame(minHeight: 64)
    .background(Tone.ground)
  }
}

/// Done at the end of a sheet's title, for one that saves each tap and stays: it only closes.
struct SheetDone: View {
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      Text("Done").type(Typography.rowMedium).foregroundStyle(Tone.primaryText)
        // Beside a long title in large letters it's the title that wraps.
        .lineLimit(1).fixedSize()
        .frame(minWidth: 44, minHeight: 44, alignment: .trailing).contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityIdentifier("sheet done")
  }
}

/// The head of a sheet with its own rows: its title, Done at the end. What it has to do for all its
/// rows is the first of them: beside Done there's no room for it in German or in large letters.
struct SheetHead: View {
  let title: Text
  let done: () -> Void

  var body: some View {
    HStack(spacing: 12) {
      title.type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
        .accessibilityAddTraits(.isHeader)
        .accessibilityIdentifier("sheet title")
      Spacer(minLength: 0)
      SheetDone(action: done)
    }
    .frame(minHeight: ControlSize.control)
  }
}

extension SheetTitle where End == EmptyView {
  init(_ name: LocalizedStringKey) { self.init(name) { EmptyView() } }
}

/// A sheet whose first page opens small and is pulled up for the rest of it. The page says where its
/// small part ends (`small end`), the sheet how far up it is.
@MainActor
@Observable
final class SmallSheet {
  var grown: Bool
  /// Words are being typed in it: the keyboard takes from its height.
  var typing = false
  fileprivate(set) var end: CGFloat = 0
  fileprivate var low: CGFloat = 0
  fileprivate var tall: CGFloat = 0
  /// The whole's height once the sheet has come to it; nil while it's on its way from another page.
  fileprivate var stood: CGFloat?

  init(grown: Bool) { self.grown = grown }

  /// How much of the whole page is seen, from 0 (its small part) to 1; it follows the finger.
  var pulled: Double {
    if tall == 0 || grown && (typing || stood == nil) { return grown ? 1 : 0 }
    return min(max((tall - low) / 100, 0), 1)
  }
}

extension View {
  /// The small part of a page ends with this.
  func endsSmall(_ sheet: SmallSheet) -> some View {
    onGeometryChange(for: CGFloat.self) { $0.frame(in: .named(PickSpace.page)).maxY } action: {
      sheet.end = $0
    }
  }
}

private enum PickSpace { static let page = "pick page" }

/// Behind what's in a sheet: tells of a tap beside that, which closes it. A swipe down doesn't call it;
/// SwiftUI says only that the sheet is gone.
struct TapBeside: UIViewRepresentable {
  let action: () -> Void

  func makeUIView(context: Context) -> Listener { Listener(action) }
  func updateUIView(_ view: Listener, context: Context) { view.action = action }
  static func dismantleUIView(_ view: Listener, coordinator: ()) { view.stop() }

  final class Listener: UIView, UIGestureRecognizerDelegate {
    var action: () -> Void
    private let tap = UITapGestureRecognizer()

    init(_ action: @escaping () -> Void) {
      self.action = action
      super.init(frame: .zero)
      isUserInteractionEnabled = false
      // It only listens: iOS's own tap closes the sheet.
      tap.cancelsTouchesInView = false
      tap.delegate = self
      tap.addTarget(self, action: #selector(tapped))
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func didMoveToWindow() {
      super.didMoveToWindow()
      stop()
      window?.addGestureRecognizer(tap)
    }

    func stop() { tap.view?.removeGestureRecognizer(tap) }

    @objc private func tapped() { action() }

    func gestureRecognizer(_ tap: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
      var one: UIResponder? = self
      while let now = one, !(now is UIViewController) { one = now.next }
      guard var sheet = one as? UIViewController else { return false }
      while let over = sheet.parent { sheet = over }
      // Not while another one stands over it, nor once it's on its way out.
      guard sheet.presentedViewController == nil, !sheet.isBeingDismissed,
        let shown = sheet.presentationController?.presentedView ?? sheet.view
      else { return false }
      return !shown.bounds.contains(touch.location(in: shown))
    }

    func gestureRecognizer(
      _ tap: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer
    ) -> Bool { true }
  }
}

/// Pages of rows in a sheet that's as tall as the page it shows: the first under its title, those
/// it opens under iOS's own bar with the way back, and no second way out beside it. With `small` the
/// first page opens small, and `done` is there once it's the whole.
struct PickPages<Page: Hashable, Content: View>: View {
  let first: Page
  @Binding var path: [Page]
  var small: SmallSheet?
  /// Done on the first page; nil: none.
  var done: (() -> Void)?
  let title: (Page) -> LocalizedStringKey
  @ViewBuilder let content: (Page) -> Content
  @State private var heights: [Page: CGFloat] = [:]
  /// The first page's title. Not taken from the safe area as for iOS's own bar: that may still have
  /// the status bar in it from when the sheet came in, and the sheet stayed that much too tall.
  @State private var head: CGFloat = 64

  var body: some View {
    NavigationStack(path: $path) {
      page(first)
        .safeAreaInset(edge: .top, spacing: 0) {
          SheetTitle(title(first)) {
            if let done, whole { SheetDone(action: done).transition(.opacity) }
          }
          .animation(.snappy, value: whole)
          .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { head = $0 }
        }
        .toolbarVisibility(.hidden, for: .navigationBar)
        .navigationDestination(for: Page.self) { at in
          page(at)
            .navigationTitle(title(at))
            .navigationBarTitleDisplayMode(.inline)
        }
    }
    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { now in
      // A page over the first is as tall as it needs, which says nothing about the first.
      if path.isEmpty { small?.tall = now }
    }
    .modifier(Heights(small: small, first: path.isEmpty, low: low, tall: tall))
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.ground)
  }

  private var whole: Bool { small?.grown ?? true }

  private var tall: CGFloat {
    let at = path.last ?? first
    return heights[at].map { at == first ? $0 + head : $0 } ?? 480
  }

  /// About what it comes to, until it's measured.
  private var low: CGFloat {
    guard let small, small.end > 0 else { return 330 }
    return small.end + Measured<Content>.under + head
  }

  private func page(_ at: Page) -> some View {
    Measured(ground: Tone.ground) { inside, over in
      heights[at] = at == first ? inside : inside + over
    } content: {
      content(at)
    }
  }
}

/// One height, or on the first page two with the small one first.
private struct Heights: ViewModifier {
  let small: SmallSheet?
  let first: Bool
  let low: CGFloat
  let tall: CGFloat

  private struct Place: Equatable {
    let first: Bool
    let tall: CGFloat
  }

  func body(content: Content) -> some View {
    let (lower, whole) = (PresentationDetent.height(low), PresentationDetent.height(tall))
    let grown = small?.grown ?? true
    // Given two new heights at once, iOS goes to the small one whichever is chosen. So a whole sheet
    // that comes back from another page, or gets another height, has only that until it's there.
    let alone = small == nil || !first || grown && small?.stood != tall
    content
      .presentationDetents(
        alone ? [whole] : [lower, whole],
        selection: Binding {
          alone || grown ? whole : lower
        } set: { now in
          // One of before a page was measured says nothing.
          guard !alone else { return }
          if now == lower { small?.grown = false } else if now == whole { small?.grown = true }
        }
      )
      .onChange(of: low, initial: true) { small?.low = low }
      .task(id: Place(first: first, tall: tall)) {
        guard let small else { return }
        guard first else { return small.stood = nil }
        if small.grown { try? await Task.sleep(for: .seconds(0.6)) }
        if !Task.isCancelled { small.stood = tall }
      }
  }
}

/// A page that scrolls where it doesn't fit, and says how tall it would be.
private struct Measured<Content: View>: View {
  let ground: Color
  /// How tall its rows are, and what's over them.
  let tall: (CGFloat, CGFloat) -> Void
  @ViewBuilder let content: Content
  @State private var inside: CGFloat = 0
  @State private var bars: CGFloat = 0
  /// Its room at the bottom.
  static var under: CGFloat { 16 }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 10) { content }
        .padding(.horizontal, 12)
        .padding(.bottom, Self.under)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { inside = $0 }
        .coordinateSpace(.named(PickSpace.page))
    }
    .scrollBounceBehavior(.basedOnSize)
    .scrollDismissesKeyboard(.immediately)
    .background(ground)
    // The bottom inset is the phone's own, or the keyboard's: iOS adds the first by itself.
    .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { bars = $0 }
    .onChange(of: inside + bars, initial: true) { if inside > 0 { tall(inside, bars) } }
  }
}
