import EnsydoKit
import SwiftUI

extension View {
  /// On a form while it has text that's nowhere else: an ended login doesn't lock the app over it.
  func unsaved(_ has: Bool) -> some View { modifier(Unsaved(has: has)) }
}

/// The forms of one sheet that have text that's nowhere else.
final class SheetForms {
  private var forms: Set<UUID> = []
  var any: Bool { !forms.isEmpty }

  func set(_ form: UUID, _ has: Bool) {
    if has { forms.insert(form) } else { forms.remove(form) }
  }
}

extension EnvironmentValues {
  /// Those of the sheet it's in.
  @Entry var sheetForms: SheetForms?
}

private struct Unsaved: ViewModifier {
  let has: Bool
  @Environment(Session.self) private var session
  @Environment(\.sheetForms) private var sheet
  @State private var form = UUID()

  func body(content: Content) -> some View {
    content
      .onAppear { set(has) }
      .onChange(of: has) { set(has) }
      .onDisappear { set(false) }
  }

  private func set(_ has: Bool) {
    session.unsaved(form, has)
    sheet?.set(form, has)
  }
}
