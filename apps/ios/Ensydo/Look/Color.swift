import SwiftUI

extension Color {
  /// One colour for light and one for dark, as 0xAARRGGBB in sRGB.
  init(light: UInt32, dark: UInt32) {
    self.init(
      uiColor: UIColor { @Sendable traits in
        UIColor(argb: traits.userInterfaceStyle == .dark ? dark : light)
      })
  }
}

extension UIColor {
  nonisolated convenience init(argb: UInt32) {
    func part(_ shift: UInt32) -> CGFloat { CGFloat((argb >> shift) & 0xFF) / 255 }
    self.init(red: part(16), green: part(8), blue: part(0), alpha: part(24))
  }
}

/// A colour the page can have, in light or in dark.
struct PageColor {
  let name: String
  let fill: UInt32
  let edge: UInt32
  let ink: UInt32
}

/// A colour that differs between pages.
struct PageTones {
  private let all: [[Color]]

  init(light: [UInt32], dark: [UInt32]) {
    all = light.map { l in dark.map { Color(light: l, dark: $0) } }
  }

  var now: Color { all[Pages.shared.light][Pages.shared.dark] }
}

extension Tints {
  /// The palette's names (the web's lib/colors.ts `PALETTE`).
  private static let palette: [String: (hue: Int, strength: String)] = [
    "red": (25, ""), "orange": (50, ""), "amber": (75, ""), "yellow": (100, ""), "lime": (125, ""),
    "green": (145, ""), "emerald": (165, ""), "teal": (185, ""), "cyan": (210, ""),
    "sky": (235, ""), "blue": (255, ""), "indigo": (275, ""), "violet": (290, ""),
    "purple": (305, ""), "magenta": (330, ""), "pink": (350, ""), "rose": (5, ""),
    "sand": (75, "soft"), "sage": (145, "soft"), "slate": (235, "soft"), "mauve": (320, "soft"),
    "gray": (285, "gray"),
  ]

  /// Its names in the order they're offered.
  static let names = [
    "red", "orange", "amber", "yellow", "lime", "green", "emerald", "teal", "cyan", "sky", "blue",
    "indigo", "violet", "purple", "magenta", "pink", "rose", "sand", "sage", "slate", "mauve",
    "gray",
  ]

  /// A list's or tag's colour as stored (`green`, `hue:200`, `hue:200:soft`); without one, blue.
  static func color(_ stored: String?) -> Color {
    var (hue, strength) = palette[stored ?? ""] ?? (255, "")
    if let parts = stored?.split(separator: ":"), parts.first == "hue", parts.count > 1,
      let n = Int(parts[1])
    {
      hue = ((n / 5 * 5) % 360 + 360) % 360
      strength = parts.count > 2 ? String(parts[2]) : ""
    }
    let tones = strength == "soft" ? soft : strength == "gray" ? gray : vivid
    guard let tone = tones[hue] else { return Tone.primary }
    return Color(light: tone.light, dark: tone.dark)
  }
}

extension Tone {
  /// The brand's gradient: the add button and what's done right after the first start.
  static let brand = LinearGradient(
    colors: [brandFrom, brandTo], startPoint: .topLeading, endPoint: .bottomTrailing)

  /// On `destructive`, whichever reads better (the Android theme's `inkOn`).
  static let onDestructive = Color(light: 0xFFFFFFFF, dark: 0xFF0A0A0A)

  /// The ring of an open task's box, by priority; nil: the quiet one.
  static func priority(_ level: Int) -> Color? {
    switch level {
    case 3: Color(light: 0xFFFB2C36, dark: 0xFFFB2C36)
    case 2: Color(light: 0xFFFE9A00, dark: 0xFFFE9A00)
    case 1: Color(light: 0xFF2B7FFF, dark: 0xFF2B7FFF)
    default: nil
    }
  }
}
