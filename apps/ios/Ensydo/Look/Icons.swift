import SwiftUI

/// The app's own icons, by Lucide's names. scripts/glyphs.ts copies their shapes out of
/// lucide.json into glyphs.json, which is small enough to read before the first frame.
enum Icon: String, CaseIterable {
  case activity = "activity"
  case add = "plus"
  case alert = "triangle-alert"
  case allSeen = "check-check"
  case alphabet = "arrow-down-a-z"
  case archive = "archive"
  case arrange = "arrow-up-down"
  case arrowUp = "arrow-up"
  case area = "layers"
  case ascending = "arrow-up-narrow-wide"
  case assigned = "user-round-check"
  case attachment = "paperclip"
  case ban = "ban"
  case bell = "bell"
  case bellOff = "bell-off"
  case subtask = "list-tree"
  case calendar = "calendar-days"
  case calendarBlank = "calendar"
  case calendarCheck = "calendar-check"
  case calendarClock = "calendar-clock"
  case calendarRange = "calendar-range"
  case camera = "camera"
  case card = "credit-card"
  case compass = "compass"
  case chart = "chart-column"
  case check = "check"
  case checklist = "list-checks"
  case chevronDown = "chevron-down"
  case chevronLeft = "chevron-left"
  case chevronRight = "chevron-right"
  case chevronUp = "chevron-up"
  case chore = "brush-cleaning"
  case clock = "clock"
  case close = "x"
  case comment = "message-square"
  case commentUnread = "message-square-dot"
  case completed = "circle-check"
  case copy = "copy"
  case deadline = "hourglass"
  case descending = "arrow-down-wide-narrow"
  case description = "notebook-text"
  case drafts = "file-pen"
  case arrow = "move-up-right"
  case blur = "grid-3x3"
  case box = "square"
  case crop = "crop"
  case drawing = "signature"
  case edit = "pencil"
  case feedback = "message-square-text"
  case file = "file"
  case filter = "list-filter"
  case flag = "flag"
  case folder = "folder-open"
  case forYou = "sparkles"
  case flame = "flame"
  case grip = "grip-vertical"
  case history = "history"
  case inbox = "inbox"
  case jump = "chevrons-up-down"
  case link = "link"
  case list = "list"
  case mail = "mail"
  case menu = "menu"
  case more = "ellipsis"
  case moon = "moon"
  case move = "folder-input"
  case nextWeek = "calendar-arrow-right"
  case hash = "hash"
  case noDate = "calendar-x"
  case nobody = "user-round-x"
  case none = "minus"
  case notes = "text-align-start"
  case overdue = "clock-alert"
  case paste = "clipboard-paste"
  case people = "users"
  case person = "user"
  case picture = "image"
  case pictures = "images"
  case plan = "list-todo"
  case play = "play"
  case phone = "smartphone"
  case note = "sticky-note"
  case pin = "pin"
  case repeats = "refresh-cw"
  case redo = "redo-2"
  case reset = "rotate-ccw"
  case restore = "undo-2"
  case rocket = "rocket"
  case routines = "repeat"
  case scan = "scan-text"
  case search = "search"
  case rows = "rows-2"
  case section = "rows-3"
  case seen = "eye"
  case place = "map-pin"
  case share = "user-round-plus"
  case skip = "skip-forward"
  case task = "square-check"
  case toBottom = "arrow-down-to-line"
  case toTop = "arrow-up-to-line"
  case unpin = "pin-off"
  case snooze = "alarm-clock"
  case someday = "sofa"
  case sprout = "sprout"
  case star = "star"
  case sun = "sun"
  case sunrise = "sunrise"
  case tag = "tag"
  case template = "layout-template"
  case trash = "trash-2"
  case unarchive = "archive-restore"
  case view = "settings-2"
  case settings = "settings"
  case timer = "timer"
  case theme = "sun-moon"
  case appearance = "palette"
  case website = "globe"
  case region = "sliders-horizontal"
  case synced = "cloud"
  case logOut = "log-out"
  case logIn = "log-in"
  case help = "circle-question-mark"
  case about = "info"
  case guide = "book-open"
  case imports = "download"
  case code = "code"
  case licenses = "scale"
  case kinds = "shapes"
  case devices = "monitor-smartphone"
  case solo = "focus"
  case sharedIn = "user-round-group"
  case everyone = "users-round"
  case shield = "shield"
  case safe = "shield-check"
  case hidden = "eye-off"
  case lock = "lock"
  case server = "server"
  case computer = "monitor"
  case terminal = "square-terminal"
  case key = "key-round"
  case robot = "bot"
  case leaves = "external-link"
  case video = "video"

  /// Its shapes, on a 24 × 24 field.
  @MainActor var path: Path { Self.paths[rawValue] ?? Path() }

  @MainActor private static let paths: [String: Path] = {
    guard let url = Bundle.main.url(forResource: "glyphs", withExtension: "json"),
      let data = try? Data(contentsOf: url),
      let shapes = try? JSONDecoder().decode([String: [String]].self, from: data)
    else { return [:] }
    return shapes.mapValues(SVGPath.path)
  }()

  /// As a picture, for what the system draws itself: its tab bar and menus.
  @MainActor func image(_ side: CGFloat = 24) -> Image { Self.picture(path, side) }

  /// An emoji keeps its colours there.
  @MainActor static func picture(_ emoji: String, _ side: CGFloat = 24) -> Image {
    let words = NSAttributedString(
      string: emoji, attributes: [.font: UIFont.systemFont(ofSize: side * 0.85)])
    let size = words.size()
    let box = CGRect(x: 0, y: 0, width: side, height: side)
    let picture = UIGraphicsImageRenderer(bounds: box).image { _ in
      words.draw(at: CGPoint(x: (side - size.width) / 2, y: (side - size.height) / 2))
    }
    return Image(uiImage: picture.withRenderingMode(.alwaysOriginal))
  }

  /// Nothing yet, with an icon's room.
  @MainActor static func empty(_ side: CGFloat = 24) -> Image { picture(Path(), side) }

  @MainActor static func picture(_ path: Path, _ side: CGFloat = 24) -> Image {
    let box = CGRect(x: 0, y: 0, width: side, height: side)
    let picture = UIGraphicsImageRenderer(bounds: box).image { context in
      let c = context.cgContext
      c.setLineWidth(side / 12)
      c.setLineCap(.round)
      c.setLineJoin(.round)
      c.addPath(SVGShape(path: path).path(in: box).cgPath)
      c.strokePath()
    }
    return Image(uiImage: picture.withRenderingMode(.alwaysTemplate))
  }
}

/// One of the app's icons in the foreground style, growing with the text.
struct Glyph: View {
  let icon: Icon
  let size: CGFloat
  /// Filled in its own colour too: a set flag, a pin.
  var filled = 0.0
  @ScaledMetric(relativeTo: .body) private var scale = 1.0

  init(_ icon: Icon, _ size: CGFloat, filled: Double = 0) {
    self.icon = icon
    self.size = size
    self.filled = filled
  }

  var body: some View {
    let side = size * scale
    let shape = SVGShape(path: icon.path)
    ZStack {
      if filled > 0 { shape.fill().opacity(filled) }
      shape.stroke(style: .init(lineWidth: side / 12, lineCap: .round, lineJoin: .round))
    }
    .frame(width: side, height: side)
    .accessibilityHidden(true)
  }
}
