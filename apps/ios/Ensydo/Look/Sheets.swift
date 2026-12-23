import SwiftUI

extension View {
  /// What a sheet holds, which is then as tall as that; longer than the screen, it scrolls.
  func fitted() -> some View { modifier(Fitted()) }
}

private struct Fitted: ViewModifier {
  @State private var height: CGFloat = 320

  func body(content: Content) -> some View {
    ScrollView {
      content.frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    }
    .scrollBounceBehavior(.basedOnSize)
    .presentationDetents([.height(height)])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
  }
}

/// A sheet's button across its width: the one to take in blue, others quiet.
struct WideButton: View {
  let name: LocalizedStringKey
  var quiet = false
  let action: () -> Void

  init(_ name: LocalizedStringKey, quiet: Bool = false, action: @escaping () -> Void) {
    self.name = name
    self.quiet = quiet
    self.action = action
  }

  var body: some View {
    Button(action: action) {
      Text(name).type(Typography.rowMedium)
        .foregroundStyle(quiet ? Tone.foreground : Tone.primaryForeground)
        .frame(maxWidth: .infinity, minHeight: 48)
        .background(
          quiet ? Tone.fillQuiet : Tone.primary, in: .rect(cornerRadius: Corner.control, style: .continuous))
        .contentShape(.rect)
    }
    .buttonStyle(.plain)
  }
}
