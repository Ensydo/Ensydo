import EnsydoKit
import SwiftUI

extension View {
  /// On a form while it has text that's nowhere else: an ended login doesn't lock the app over it.
  func unsaved(_ has: Bool) -> some View { modifier(Unsaved(has: has)) }
}

private struct Unsaved: ViewModifier {
  let has: Bool
  @Environment(Session.self) private var session
  @State private var form = UUID()

  func body(content: Content) -> some View {
    content
      .onAppear { session.unsaved(form, has) }
      .onChange(of: has) { session.unsaved(form, has) }
      .onDisappear { session.unsaved(form, false) }
  }
}
