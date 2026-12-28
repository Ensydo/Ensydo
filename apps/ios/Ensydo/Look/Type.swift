import SwiftUI

/// One of the Android app's text styles (`Typography`, Tokens.swift), in points at the default text size.
struct TypeStyle {
  let size: CGFloat
  let line: CGFloat
  let weight: Font.Weight
  /// In ems, as in the CSS.
  let tracking: CGFloat
  let tabular: Bool

  /// The system's text style it grows with: small text has to grow more than a title does.
  var relative: Font.TextStyle {
    switch size {
    case 24...: .title2
    case 16...: .body
    case 14...: .subheadline
    case 12...: .footnote
    default: .caption2
    }
  }
}

extension Typography {
  /// A page's name, as large as Android's (ListHeader.kt, TITLE).
  static let header = TypeStyle(
    size: 30, line: 36, weight: .semibold, tracking: -0.02, tabular: false)
}

extension View {
  /// Text in one of `Typography`'s styles, following Dynamic Type.
  func type(_ style: TypeStyle) -> some View {
    modifier(TypeModifier(style: style, pads: true))
  }

  /// The same for what a list's rows begin with. Without the line's room at its ends, which would
  /// keep the list off the screen's edge: it's cut off above the home indicator then.
  func rowType(_ style: TypeStyle) -> some View {
    modifier(TypeModifier(style: style, pads: false))
  }
}

extension View {
  /// A box in front of a field: in the middle of its first line. (By the baseline it would slip:
  /// an empty field that grows has its baseline elsewhere.)
  func onFirstLine(of style: TypeStyle) -> some View { modifier(FirstLine(style: style)) }
}

private struct FirstLine: ViewModifier {
  @ScaledMetric private var line: CGFloat
  init(style: TypeStyle) {
    _line = ScaledMetric(wrappedValue: style.line, relativeTo: style.relative)
  }
  func body(content: Content) -> some View { content.frame(height: line) }
}

private struct TypeModifier: ViewModifier {
  let style: TypeStyle
  let pads: Bool
  @ScaledMetric private var scale: CGFloat

  init(style: TypeStyle, pads: Bool) {
    self.style = style
    self.pads = pads
    _scale = ScaledMetric(wrappedValue: 1, relativeTo: style.relative)
  }

  func body(content: Content) -> some View {
    let font = Font.system(size: style.size * scale, weight: style.weight)
    // What the style's line has over the font's own: between the lines, and half of it at each end.
    let own = UIFont.systemFont(ofSize: style.size * scale).lineHeight
    let extra = max(0, style.line * scale - own)
    content
      .font(style.tabular ? font.monospacedDigit() : font)
      .tracking(style.tracking * style.size * scale)
      .lineSpacing(extra)
      .padding(.vertical, pads ? extra / 2 : 0)
  }
}

extension Text {
  /// A field's placeholder: iOS's own is too pale to read on our cards.
  static func quiet(_ words: LocalizedStringKey) -> Text {
    Text(words).foregroundStyle(Tone.mutedForeground)
  }
}
