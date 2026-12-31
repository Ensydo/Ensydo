import Foundation
import Testing

@testable import EnsydoKit

// @feature:tasks.open-details
@Suite struct ColumnsTests {
  private func columns(
    _ width: CGFloat, _ height: CGFloat = 1000, text: CGFloat = 1, task: Bool = false
  ) -> Columns {
    Columns(width: width, height: height, text: text, taskOpen: task)
  }

  @Test func theWindowDecidesHowMany() {
    #expect([320, 599].map { columns($0).count } == [1, 1])
    #expect([600, 744, 834, 1199].map { columns($0).count } == [2, 2, 2, 2])
    #expect([1200, 1376].map { columns($0).count } == [3, 3])
    // A phone on its side.
    #expect(columns(956, 440).count == 1)
  }

  @Test func largeTextNeedsTheRoomItself() {
    #expect(columns(834, text: 1.5).count == 1)
    #expect(columns(1376, text: 1.2).count == 2)
    #expect(columns(1200, text: 0.8).count == 3)
  }

  @Test func theTaskTakesItsPartOfTheWindow() {
    let two = columns(834, task: true)
    #expect(two.list == 834 * 0.47)
    #expect(two.task == 834 - two.list)
    #expect(columns(1180, task: true).list == 480)
    #expect(columns(610, task: true).list == 300)
    let three = columns(1376, task: true)
    #expect(three.browse == 302)
    #expect(three.task == (1376 - 302) * 0.44)
    #expect(columns(1210, task: true).task == 420)
    #expect(columns(2000, task: true).task == 500)
  }

  @Test func theyFillTheWindow() {
    for width in stride(from: 320 as CGFloat, through: 2200, by: 7) {
      for task in [true, false] {
        let one = columns(width, task: task)
        #expect(abs(one.browse + one.list + one.task - width) < 0.001)
        #expect(one.count == 1 || one.list >= 300)
        #expect((one.task > 0) == (task && one.count > 1))
      }
    }
  }

  /// Turned while a sheet lies over it.
  @Test func browseStaysWhereItIs() {
    for width in stride(from: 100 as CGFloat, through: 1500, by: 50) {
      for (beside, task) in [(true, true), (true, false), (false, true), (false, false)] {
        let one = Columns(width: width, height: 1000, text: 1, taskOpen: task, beside: beside)
        #expect(one.browse == (beside ? 302 : 0))
        #expect(one.list >= 0 && one.task >= 0)
      }
    }
  }

  @Test func rowsStayReadable() {
    #expect(columns(834).side == 87)
    #expect(columns(1210).side == 124)
    #expect(columns(834, task: true).side == 0)
    #expect(columns(599).side == 0)
    #expect(Columns.one.side == 0)
  }
}
