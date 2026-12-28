import SwiftUI

/// How times are written: as the phone does, or as Settings says for every device.
@Observable
final class Formats {
  static let shared = Formats()
  /// `auto`, `12` or `24`.
  var time = "auto"

  var locale: Locale {
    guard time == "12" || time == "24" else { return .autoupdatingCurrent }
    var parts = Locale.Components(locale: .current)
    parts.hourCycle = time == "24" ? .zeroToTwentyThree : .oneToTwelve
    return Locale(components: parts)
  }
}

/// How much air the rows of tasks have, on this device.
enum Density: String, CaseIterable {
  case compact, normal, roomy

  static let key = "density"

  /// Above and below a row.
  var air: CGFloat {
    switch self {
    case .compact: RowPadding.compactTop
    case .normal: RowPadding.normalTop
    case .roomy: RowPadding.roomyTop
    }
  }
}

/// The Notes view among Browse's places, on this device.
enum NotesPlace {
  static let key = "notesView"
}

extension EnvironmentValues {
  @Entry var density = Density.normal
}

/// Light, dark or as the phone is, on this device.
enum Theme: String, CaseIterable {
  case light, dark, system

  static let key = "theme"

  /// On the windows, so it holds for sheets, alerts and menus too.
  func apply() {
    let style: UIUserInterfaceStyle =
      switch self {
      case .light: .light
      case .dark: .dark
      case .system: .unspecified
      }
    for scene in UIApplication.shared.connectedScenes {
      for window in (scene as? UIWindowScene)?.windows ?? [] {
        window.overrideUserInterfaceStyle = style
      }
    }
  }
}
