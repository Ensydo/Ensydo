import EnsydoKit
import SwiftUI
import UIKit

/// How a note's lines look in a text view: as `NoteView` shows them, so nothing moves when the
/// words are tapped to be written.
struct NoteInk {
  let traits: UITraitCollection
  let base: TypeStyle
  var align: NSTextAlignment = .natural

  func style(_ line: NoteText.Line) -> TypeStyle {
    line.kind == .paragraph ? base : NoteLook.style(line)
  }

  func font(_ line: NoteText.Line, _ marks: Set<NoteText.Mark> = []) -> UIFont {
    let style = style(line)
    let size = style.size * scale(style)
    var weight: UIFont.Weight =
      switch style.weight {
      case .semibold: .semibold
      case .bold: .bold
      case .medium: .medium
      default: .regular
      }
    if marks.contains(.bold) { weight = .semibold }
    let mono = line.kind == .code || marks.contains(.code)
    let font: UIFont =
      mono
      ? .monospacedSystemFont(ofSize: size, weight: weight) : .systemFont(ofSize: size, weight: weight)
    let known = font.fontDescriptor
    guard marks.contains(.italic),
      let slanted = known.withSymbolicTraits(known.symbolicTraits.union(.traitItalic))
    else { return font }
    return UIFont(descriptor: slanted, size: size)
  }

  func scale(_ style: TypeStyle) -> CGFloat {
    let text: UIFont.TextStyle =
      switch style.relative {
      case .title2: .title2
      case .body: .body
      case .subheadline: .subheadline
      case .footnote: .footnote
      default: .caption2
      }
    return UIFontMetrics(forTextStyle: text).scaledValue(for: 1, compatibleWith: traits)
  }

  /// What the style's line has over the font's own.
  func extra(_ line: NoteText.Line) -> CGFloat {
    let style = style(line)
    let own = UIFont.systemFont(ofSize: style.size * scale(style)).lineHeight
    return max(0, style.line * scale(style) - own)
  }

  func ink(_ line: NoteText.Line) -> UIColor {
    UIColor(line.muted ? Tone.mutedForeground : Tone.foreground)
  }

  /// Where a line's words begin.
  func lead(_ line: NoteText.Line) -> CGFloat {
    var lead = NoteLook.quoteStep * CGFloat(line.quote) + NoteLook.indent * CGFloat(line.depth)
    if case .check = line.marker { lead += 4 }
    if line.kind == .code { lead += NoteLook.codeSide }
    return lead
  }

  /// The room over a line, `above` it another one or none.
  func gap(_ line: NoteText.Line, above: NoteText.Line?) -> CGFloat {
    (above.map { NoteLook.gap($0, line) } ?? 0) + (line.kind == .code ? NoteLook.codeEnds : 0)
  }

  func attributes(
    _ line: NoteText.Line, above: NoteText.Line?, marks: Set<NoteText.Mark> = [], link: Bool = false
  ) -> [NSAttributedString.Key: Any] {
    let page = NSMutableParagraphStyle()
    page.firstLineHeadIndent = lead(line)
    page.headIndent = lead(line)
    page.paragraphSpacingBefore = gap(line, above: above)
    page.lineSpacing = extra(line)
    page.alignment = align
    if line.kind == .code {
      page.tailIndent = -NoteLook.codeSide
      page.paragraphSpacing = NoteLook.codeEnds
    }
    let style = style(line)
    var out: [NSAttributedString.Key: Any] = [
      .paragraphStyle: page, .font: font(line, marks),
      .foregroundColor: link ? UIColor(Tone.link) : ink(line),
      .kern: style.tracking * style.size * scale(style),
    ]
    if marks.contains(.strike) || line.marker == .check(true) {
      out[.strikethroughStyle] = NSUnderlineStyle.single.rawValue
    }
    if marks.contains(.code) { out[.backgroundColor] = UIColor(Tone.muted) }
    return out
  }

  /// A line's words; `end`: the break after it, which has its look.
  func written(_ line: NoteText.Line, above: NoteText.Line?, end: Bool) -> NSAttributedString {
    let out = NSMutableAttributedString()
    for piece in line.pieces() {
      let look = attributes(line, above: above, marks: piece.marks, link: piece.url != nil)
      if piece.picture {
        let picture = NSMutableAttributedString(attachment: words(piece.text, look))
        picture.addAttributes(look, range: NSRange(location: 0, length: picture.length))
        out.append(picture)
      } else {
        let text = piece.text.replacingOccurrences(of: "\n", with: "\u{2028}")
        out.append(NSAttributedString(string: text, attributes: look))
      }
    }
    if end { out.append(NSAttributedString(string: "\n", attributes: attributes(line, above: above))) }
    return out
  }

  /// A picture isn't loaded: it's there as what it shows, and as one thing to the caret.
  private func words(_ text: String, _ look: [NSAttributedString.Key: Any]) -> NSTextAttachment {
    let words = NSAttributedString(string: text.isEmpty ? "🖼" : text, attributes: look)
    let page = NSMutableAttributedString(attributedString: words)
    page.addAttribute(
      .paragraphStyle, value: NSParagraphStyle.default, range: NSRange(location: 0, length: page.length))
    let whole = page.size()
    let size = CGSize(width: min(whole.width.rounded(.up), 240), height: whole.height.rounded(.up))
    let attachment = NSTextAttachment()
    traits.performAsCurrent {
      attachment.image = UIGraphicsImageRenderer(size: size).image { _ in
        page.draw(in: CGRect(origin: .zero, size: size))
      }
    }
    attachment.accessibilityLabel = text
    let under = (look[.font] as? UIFont)?.descender ?? 0
    attachment.bounds = CGRect(origin: CGPoint(x: 0, y: under), size: size)
    return attachment
  }
}
