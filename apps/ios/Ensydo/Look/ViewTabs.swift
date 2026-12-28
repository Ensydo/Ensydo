import SwiftUI

/// A page's views under its name: iOS' own switcher, over the whole width.
struct ViewTabs<Choice: Hashable>: View {
  let choices: [(choice: Choice, name: String)]
  @Binding var chosen: Choice

  var body: some View {
    Picker("View", selection: $chosen.animation(.snappy)) {
      ForEach(choices, id: \.choice) { Text($0.name).tag($0.choice) }
    }
    .pickerStyle(.segmented)
    .controlSize(.large)
    .labelsHidden()
    .padding(.horizontal, 16)
    .padding(.top, 8)
    .padding(.bottom, 6)
    .sensoryFeedback(.selection, trigger: chosen)
  }
}
