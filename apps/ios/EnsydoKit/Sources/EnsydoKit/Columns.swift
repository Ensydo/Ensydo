import Foundation

/// How a window is shared out, by its size and not by the device: one column, the phone's; from
/// `two` wide the open task beside its list; from `three` Browse before the list too. The numbers are
/// the native Android app's (`ui/Columns.kt`), a point for a dp.
public struct Columns: Equatable, Sendable {
  static let two: CGFloat = 600
  static let three: CGFloat = 1200
  /// A lower window (a phone on its side) stays one column, however wide.
  static let low: CGFloat = 480
  static let browse: CGFloat = 302
  /// Rows are no wider than this, in the middle of their column.
  static let readable: CGFloat = 660

  public let count: Int
  /// Browse's own column; 0: it's one of the tabs.
  public let browse: CGFloat
  /// The list's: all there is while no task is open.
  public let list: CGFloat
  /// The open task's; 0: none is open beside the list.
  public let task: CGFloat

  /// The phone's: nobody asks how wide it is.
  public static let one = Columns(count: 1, browse: 0, list: 0, task: 0)

  private init(count: Int, browse: CGFloat, list: CGFloat, task: CGFloat) {
    (self.count, self.browse, self.list, self.task) = (count, browse, list, task)
  }

  /// `text`: how much larger than usual its text is. It needs the room itself, so the columns come
  /// later then. `beside`: whether Browse stays beside the list or away from it, whatever the size
  /// says (a sheet lies over the window, and what's typed there may be Browse's).
  public init(
    width: CGFloat, height: CGFloat, text: CGFloat, taskOpen: Bool, beside: Bool? = nil
  ) {
    let room = width / max(1, text)
    count = height < Self.low || room < Self.two ? 1 : room < Self.three ? 2 : 3
    browse = beside ?? (count == 3) ? Self.browse : 0
    let rest = max(width - browse, 0)
    let task: CGFloat =
      switch count {
      case 2 where taskOpen: rest - min(max(rest * 0.47, 300), 480)
      case 3 where taskOpen: min(max(rest * 0.44, 420), 500)
      default: 0
      }
    self.task = max(task, 0)
    list = rest - self.task
  }

  /// What the list keeps free on each side.
  public var side: CGFloat { count == 1 ? 0 : max((list - Self.readable) / 2, 0) }
}
