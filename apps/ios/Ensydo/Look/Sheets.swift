import SwiftUI

extension View {
  /// What a sheet holds, which is then as tall as that; longer than the screen, it scrolls.
  func fitted(on ground: Color = Tone.card) -> some View { modifier(Fitted(ground: ground)) }
}

private struct Fitted: ViewModifier {
  let ground: Color
  @State private var height: CGFloat = 320

  func body(content: Content) -> some View {
    ScrollView {
      content.frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
    }
    .scrollBounceBehavior(.basedOnSize)
    .presentationDetents([.height(height)])
    .presentationDragIndicator(.visible)
    .presentationBackground(ground)
  }
}

/// A sheet's button across its width: the one to take in blue, others quiet.
struct WideButton: View {
  /// Off, it stays readable: the plain style dims the words once more than their ground.
  private struct Wide: ButtonStyle {
    @Environment(\.isEnabled) private var on
    func makeBody(configuration: Configuration) -> some View {
      configuration.label.opacity(!on ? 0.5 : configuration.isPressed ? 0.8 : 1)
    }
  }

  let name: LocalizedStringKey
  var quiet = false
  var destructive = false
  /// Only as wide as its words, on a card.
  var narrow = false
  let action: () -> Void
  @Environment(\.onGround) private var onGround

  init(
    _ name: LocalizedStringKey, quiet: Bool = false, destructive: Bool = false,
    narrow: Bool = false, action: @escaping () -> Void
  ) {
    self.name = name
    self.quiet = quiet
    self.narrow = narrow
    self.destructive = destructive
    self.action = action
  }

  private var ground: Color {
    if quiet { return onGround ? Tone.cardsCard : Tone.fillQuiet }
    return destructive ? Tone.destructive : Tone.primary
  }

  var body: some View {
    Button(action: action) {
      Text(name).type(Typography.rowMedium)
        .foregroundStyle(
          quiet ? Tone.foreground : destructive ? Tone.onDestructive : Tone.primaryForeground)
        .padding(.horizontal, narrow ? 20 : 0)
        .frame(maxWidth: narrow ? nil : .infinity, minHeight: 48)
        .background(
          ground, in: .rect(cornerRadius: Corner.control, style: .continuous))
        .contentShape(.rect)
    }
    .buttonStyle(Wide())
  }
}
