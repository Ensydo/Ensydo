import SwiftUI

/// How far the table's days are moved towards earlier ones: one for the header and every row, so
/// they move together.
@MainActor
@Observable
final class DaysPan {
  static let column: CGFloat = 32

  /// 0 with today at the right edge.
  private(set) var shift: CGFloat = 0
  /// The whole columns moved: the rows are made anew only when this changes.
  private(set) var at = 0
  /// How many days don't fit.
  private var spare = 0

  func reach(_ days: Int) {
    guard days != spare else { return }
    spare = days
    move(to: shift)
  }

  func by(_ x: CGFloat) { move(to: shift + x) }

  /// Let go, it runs on a little and stops at a whole day.
  func settle(_ speed: CGFloat) {
    let column = ((shift + speed * 0.15) / Self.column).rounded()
    withAnimation(.snappy) { move(to: column * Self.column) }
  }

  var canEarlier: Bool { at < spare }
  var canLater: Bool { at > 0 }

  private func move(to x: CGFloat) {
    shift = min(max(x, 0), CGFloat(spare) * Self.column)
    let now = Int(shift / Self.column)
    if now != at { at = now }
  }
}

/// A row's days, or the header's: as many as fit, today at the right, with the earlier ones a
/// swipe away.
struct DaysWindow<Day: View>: View {
  let pan: DaysPan
  /// How many there are, and how many fit.
  let days: Int
  let shown: Int
  /// The day so many days back; `inView`: it's in the window by now.
  @ViewBuilder let day: (_ back: Int, _ inView: Bool) -> Day

  var body: some View {
    // A few beside those in view, so that none is missing while it moves.
    let first = max(0, pan.at - 2)
    let last = min(days - 1, pan.at + shown + 2)
    HStack(spacing: 0) {
      if first <= last {
        ForEach((first...last).reversed(), id: \.self) { back in
          day(back, back >= pan.at && back < pan.at + shown).frame(width: DaysPan.column)
        }
      }
    }
    .fixedSize(horizontal: true, vertical: false)
    .padding(.trailing, DaysPan.column * CGFloat(first))
    .modifier(Moved(pan: pan))
    .frame(width: DaysPan.column * CGFloat(shown), alignment: .trailing)
    .clipped()
    .contentShape(.rect)
    .gesture(SidewaysPan { pan.by($0) } ended: { pan.settle($0) })
  }

  /// Read here alone, a move draws the days elsewhere without making them anew.
  private struct Moved: ViewModifier {
    let pan: DaysPan
    func body(content: Content) -> some View { content.offset(x: pan.shift) }
  }
}
