import SwiftUI
import UIKit

/// A page's views under its name: iOS' own switcher, over the whole width.
struct ViewTabs<Choice: Hashable & Sendable>: View {
  let choices: [(choice: Choice, name: String)]
  @Binding var chosen: Choice

  var body: some View {
    Switcher(
      names: choices.map(\.name), chosen: choices.firstIndex { $0.choice == chosen } ?? 0
    ) { at in
      withAnimation(.snappy) { chosen = choices[at].choice }
    }
    .padding(.horizontal, 16)
    .padding(.top, 8)
    .padding(.bottom, 6)
    .sensoryFeedback(.selection, trigger: chosen)
  }
}

/// iOS' switcher itself. A tap shows its choice at once and is told a moment later: SwiftUI's
/// segmented picker, drawn anew in between, puts the old choice back, and that one is told. While a
/// page's tasks were still coming, one tap in ten was lost. So here only a new choice of ours is set.
private struct Switcher: UIViewRepresentable {
  let names: [String]
  let chosen: Int
  let choose: (Int) -> Void

  final class Keeper: NSObject {
    var names: [String] = []
    var chosen: Int?
    var choose: (Int) -> Void = { _ in }

    @objc func changed(_ control: UISegmentedControl) { choose(control.selectedSegmentIndex) }
  }

  func makeCoordinator() -> Keeper { Keeper() }

  func makeUIView(context: Context) -> UISegmentedControl {
    let control = UISegmentedControl()
    control.addTarget(
      context.coordinator, action: #selector(Keeper.changed), for: .valueChanged)
    return control
  }

  func updateUIView(_ control: UISegmentedControl, context: Context) {
    let keeper = context.coordinator
    keeper.choose = choose
    if keeper.names != names {
      keeper.names = names
      keeper.chosen = nil
      control.removeAllSegments()
      for (at, name) in names.enumerated() {
        control.insertSegment(withTitle: name, at: at, animated: false)
      }
    }
    if keeper.chosen != chosen {
      keeper.chosen = chosen
      control.selectedSegmentIndex = chosen
    }
  }

  func sizeThatFits(
    _ room: ProposedViewSize, uiView control: UISegmentedControl, context: Context
  ) -> CGSize? {
    CGSize(width: room.width ?? control.intrinsicContentSize.width, height: 48)
  }
}
