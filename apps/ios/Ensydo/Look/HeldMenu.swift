import SwiftUI
import Synchronization

/// A menu that stays as it is while it's open. iOS builds an open menu's lines anew when the page
/// behind it is drawn again (a sync, a change that has just been saved), and a tap that's under way
/// on one of them is lost: the menu stays open and nothing happens.
struct HeldMenu<Items: View, Label: View>: View {
  @ViewBuilder let items: Items
  @ViewBuilder let label: Label
  @State private var hold = MenuHold()
  /// Closed, it takes in what changed meanwhile.
  @State private var closed = 0

  var body: some View {
    let _ = closed
    Inner(items: items, label: label, hold: hold) { closed += 1 }.equatable()
  }

  private struct Inner: View, Equatable {
    let items: Items
    let label: Label
    let hold: MenuHold
    let close: @MainActor () -> Void

    nonisolated static func == (one: Self, other: Self) -> Bool {
      other.hold.open
    }

    var body: some View {
      Menu {
        items
          .onAppear { hold.open = true }
          .onDisappear {
            guard hold.open else { return }
            hold.open = false
            close()
          }
      } label: {
        label
      }
    }
  }
}

/// Whether a menu is open; it's asked, never watched.
nonisolated final class MenuHold: Sendable {
  private let state = Mutex(false)
  var open: Bool {
    get { state.withLock { $0 } }
    set { state.withLock { $0 = newValue } }
  }
}
