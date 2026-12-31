import SwiftUI

/// The page's colour in light and in dark. It's synced; the copy kept here is for the first frame,
/// before the settings are read. What shows a `Tone` that depends on it is drawn anew with it.
@Observable
final class Pages {
  static let shared = Pages()

  /// Which of `PageColor.light` and `.dark`.
  private(set) var light: Int
  private(set) var dark: Int

  private init() {
    light = Self.place(UserDefaults.standard.string(forKey: "lightBackground"), PageColor.light)
    dark = Self.place(UserDefaults.standard.string(forKey: "darkBackground"), PageColor.dark)
  }

  /// A name this version doesn't know (a newer app's) is the default.
  static func place(_ name: String?, _ colors: [PageColor]) -> Int {
    colors.firstIndex { $0.name == name } ?? 0
  }

  func follow(light: String, dark: String) {
    let (l, d) = (Self.place(light, PageColor.light), Self.place(dark, PageColor.dark))
    if l != self.light { self.light = l }
    if d != self.dark { self.dark = d }
    // Not a throwaway profile's.
    guard !Launch.demo, !Launch.fresh else { return }
    UserDefaults.standard.set(light, forKey: "lightBackground")
    UserDefaults.standard.set(dark, forKey: "darkBackground")
  }
}
