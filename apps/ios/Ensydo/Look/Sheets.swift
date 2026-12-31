import SwiftUI

extension View {
  /// What a sheet holds, which is then as tall as that; longer than the screen, it scrolls.
  func fitted(on ground: Color = Tone.card) -> some View {
    modifier(Fitted(ground: ground) { EmptyView() })
  }

  /// The same under a head that stays while the rest scrolls: Done is always in sight.
  func fitted<Head: View>(@ViewBuilder under head: () -> Head) -> some View {
    modifier(Fitted(ground: Tone.card, head: head))
  }
}

private struct Fitted<Head: View>: ViewModifier {
  let ground: Color
  let head: Head
  @State private var top: CGFloat = 0
  @State private var height: CGFloat = 320

  init(ground: Color, @ViewBuilder head: () -> Head) {
    self.ground = ground
    self.head = head()
  }

  func body(content: Content) -> some View {
    VStack(spacing: 0) {
      VStack(spacing: 0) { head }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { top = $0 }
      ScrollView {
        content.frame(maxWidth: .infinity, alignment: .leading)
          .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
      }
      .scrollBounceBehavior(.basedOnSize)
    }
    .presentationDetents([.height(top + height)])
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

  var body: some View {
    Button(action: action) {
      Text(name).type(Typography.rowMedium)
        .foregroundStyle(
          quiet ? Tone.foreground : destructive ? Tone.onDestructive : Tone.primaryForeground)
        .padding(.horizontal, narrow ? 20 : 0)
        .frame(maxWidth: narrow ? nil : .infinity, minHeight: 48)
        .background(
          quiet ? Tone.fillQuiet : destructive ? Tone.destructive : Tone.primary,
          in: .rect(cornerRadius: Corner.control, style: .continuous))
        .contentShape(.rect)
    }
    .buttonStyle(Wide())
  }
}
