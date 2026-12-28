import SwiftUI

/// A page's views under its name (Android's ViewTabs): the one shown on a pill that slides to the
/// next.
struct ViewTabs<Choice: Hashable>: View {
  let choices: [(choice: Choice, name: String, id: String)]
  @Binding var chosen: Choice
  @Namespace private var space

  var body: some View {
    Parts {
      ForEach(choices, id: \.choice) { one in
        let on = one.choice == chosen
        Button { chosen = one.choice } label: {
          Text(one.name).type(Typography.rowMedium).lineLimit(1).minimumScaleFactor(0.5)
            .foregroundStyle(on ? Tone.foreground : Tone.mutedForeground)
            .padding(.horizontal, 8)
            .frame(maxWidth: .infinity, minHeight: 38)
            .background {
              if on {
                Capsule().fill(Tone.background)
                  .shadow(color: .black.opacity(0.06), radius: 3, y: 1)
                  .matchedGeometryEffect(id: "pill", in: space)
              }
            }
            // 44 to the finger.
            .padding(.vertical, 3)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(on ? .isSelected : [])
        .accessibilityIdentifier(one.id)
      }
    }
    .padding(.horizontal, 12)
    .padding(.bottom, 5)
    .animation(.snappy, value: chosen)
    .sensoryFeedback(.selection, trigger: chosen)
  }
}

/// Side by side over the whole width: each as wide as its word and an equal share of what's left;
/// too wide together, all narrower alike.
private struct Parts: Layout {
  private func widths(_ parts: Subviews, _ width: CGFloat) -> [CGFloat] {
    let own = parts.map { $0.sizeThatFits(.unspecified).width }
    let sum = own.reduce(0, +)
    guard sum > 0 else { return own }
    if sum > width { return own.map { $0 * width / sum } }
    return own.map { $0 + (width - sum) / CGFloat(own.count) }
  }

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let own = subviews.map { $0.sizeThatFits(.unspecified) }
    return CGSize(
      width: proposal.width ?? own.map(\.width).reduce(0, +), height: own.map(\.height).max() ?? 0)
  }

  func placeSubviews(
    in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()
  ) {
    var x = bounds.minX
    for (part, width) in zip(subviews, widths(subviews, bounds.width)) {
      part.place(
        at: CGPoint(x: x, y: bounds.minY), proposal: .init(width: width, height: bounds.height))
      x += width
    }
  }
}
