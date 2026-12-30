import SwiftUI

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
  let id: String
  let tap: () -> Void
  @Environment(\.isEnabled) private var enabled
  @Environment(\.dynamicTypeSize) private var size

  init(
    _ name: LocalizedStringKey, _ icon: Icon? = nil, note: String? = nil, value: String? = nil,
    checked: Bool = false, opens: Bool = false, id: String, tap: @escaping () -> Void
  ) {
    self.name = Text(name)
    self.icon = icon
    self.note = note
    self.value = value
    self.checked = checked
    self.opens = opens
    self.id = id
    self.tap = tap
  }

  init(
    verbatim name: String, _ icon: Icon? = nil, dot: Color? = nil, note: String? = nil,
    late: Bool = false, value: String? = nil, checked: Bool = false, out: Bool = false, count: Int? = nil,
    some: String? = nil, id: String,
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
    self.id = id
    self.tap = tap
  }

  var body: some View {
    // In large text there's no room for the value beside the name.
    let narrow = size.isAccessibilitySize
    Button(action: tap) {
      HStack(spacing: 14) {
        if let icon {
          Glyph(icon, 20).foregroundStyle(Tone.mutedForeground).frame(width: 22)
        } else if let dot {
          Circle().fill(dot).frame(width: 10, height: 10).frame(width: 22)
        }
        VStack(alignment: .leading, spacing: 0) {
          name.strikethrough(out).type(Typography.rowTitle)
            .foregroundStyle(out ? Tone.mutedForeground : Tone.foreground)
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
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 6)
      .frame(minHeight: 52)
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

extension SheetTitle where End == EmptyView {
  init(_ name: LocalizedStringKey) { self.init(name) { EmptyView() } }
}

/// Pages of rows in a sheet that's as tall as the page it shows: the first under its title, those
/// it opens under iOS's own bar with the way back.
struct PickPages<Page: Hashable, Content: View>: View {
  let first: Page
  @Binding var path: [Page]
  let title: (Page) -> LocalizedStringKey
  @ViewBuilder let content: (Page) -> Content
  @State private var heights: [Page: CGFloat] = [:]

  var body: some View {
    NavigationStack(path: $path) {
      page(first)
        .safeAreaInset(edge: .top, spacing: 0) { SheetTitle(title(first)) }
        .toolbarVisibility(.hidden, for: .navigationBar)
        .navigationDestination(for: Page.self) { at in
          page(at)
            .navigationTitle(title(at))
            .navigationBarTitleDisplayMode(.inline)
        }
    }
    .presentationDetents([.height(heights[path.last ?? first] ?? 480)])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.ground)
  }

  private func page(_ at: Page) -> some View {
    Measured(ground: Tone.ground) { heights[at] = $0 } content: { content(at) }
  }
}

/// A page that scrolls where it doesn't fit, and says how tall it would be.
private struct Measured<Content: View>: View {
  let ground: Color
  let tall: (CGFloat) -> Void
  @ViewBuilder let content: Content
  @State private var inside: CGFloat = 0
  @State private var bars: CGFloat = 0

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 10) { content }
        .padding(.horizontal, 12)
        .padding(.bottom, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { inside = $0 }
    }
    .scrollBounceBehavior(.basedOnSize)
    .scrollDismissesKeyboard(.immediately)
    .background(ground)
    // The bottom inset is the phone's own, or the keyboard's: iOS adds the first by itself.
    .onGeometryChange(for: CGFloat.self) { $0.safeAreaInsets.top } action: { bars = $0 }
    .onChange(of: inside + bars, initial: true) { if inside > 0 { tall(inside + bars) } }
  }
}
