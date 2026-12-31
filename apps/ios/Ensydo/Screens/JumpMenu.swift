import EnsydoKit
import SwiftUI

// @feature:views.jump-menu
/// A heading to go to on a long page.
struct Jump: Identifiable {
  /// The `id` its heading has there.
  let id: String
  let name: String
  /// How many tasks it has.
  var count = 0

  /// Rows without any height, first and last on a page.
  static let top = "top"
  static let bottom = "bottom"

  init(_ id: String, _ name: String, _ tasks: [TaskRow] = []) {
    self.init(id: id, name: name, count: tasks.count)
  }
  init(id: String, name: String, count: Int) {
    self.id = id
    self.name = name
    self.count = count
  }
}

/// The page's first or last row.
struct PageEdge: View {
  let id: String
  init(_ id: String) { self.id = id }

  var body: some View {
    Color.clear.frame(height: 0).pageRow().id(id).accessibilityHidden(true)
  }
}

extension ListScreen.Key {
  /// Its heading's `id`.
  var place: String {
    [kind, date, priority.map(String.init), tag, id].compactMap(\.self).joined(separator: " ")
  }
}

extension View {
  /// Beside the plus while the page is longer than the screen: its headings, its top and its end.
  /// Nil: a page that has none. `finding`: the filter's field is open under the page's name, so
  /// that has to show.
  func jumps(_ all: [Jump]?, finding: Bool = false) -> some View {
    modifier(Jumping(all: all, finding: finding))
  }
}

extension View {
  /// The same over a board: its columns, once there's another one to go to.
  func jumps(columns all: [Jump], to at: Binding<String?>) -> some View {
    modifier(ColumnJumping(all: all, at: at))
  }
}

private struct ColumnJumping: ViewModifier {
  let all: [Jump]
  @Binding var at: String?
  @Environment(Session.self) private var session

  func body(content: Content) -> some View {
    content.overlay(alignment: .bottomTrailing) {
      ZStack {
        if all.count > 1, session.undoable == nil {
          JumpMenu(all: all, ends: false) { place, _ in withAnimation { at = place } }
            .transition(.opacity)
        }
      }
    }
  }
}

private struct Jumping: ViewModifier {
  let all: [Jump]?
  let finding: Bool
  @State private var long = false

  nonisolated private struct Place: Equatable {
    let long: Bool
    /// How much of the screen the page's head takes.
    let head: CGFloat
    let atTop: Bool
  }

  @Environment(Session.self) private var session
  @Environment(Picking.self) private var picking: Picking?

  func body(content: Content) -> some View {
    ScrollViewReader { reader in
      content
        .onScrollGeometryChange(for: Place.self) {
          Place(
            long: $0.contentSize.height + $0.contentInsets.top + $0.contentInsets.bottom
              > $0.containerSize.height + 1,
            head: $0.contentInsets.top, atTop: $0.contentOffset.y + $0.contentInsets.top < 1)
        } action: { was, now in
          if long != now.long { long = now.long }
          // The head got higher over a page that was at its top: it stays there.
          if was.head != now.head, was.atTop, !now.atTop { reader.scrollTo(Jump.top, anchor: .top) }
        }
        .scrollDismissesKeyboard(finding ? .immediately : .automatic)
        .overlay(alignment: .bottomTrailing) {
          ZStack {
            // What was just done is said in its place.
            if let all, long, session.undoable == nil, picking?.on != true {
              JumpMenu(all: all) { place, anchor in
                withAnimation { reader.scrollTo(place, anchor: anchor) }
              }
              .transition(.opacity)
            }
          }
          .animation(.snappy, value: long)
        }
        .onChange(of: finding) {
          if finding { withAnimation { reader.scrollTo(Jump.top, anchor: .top) } }
        }
    }
  }

}

private struct JumpMenu: View {
  let all: [Jump]
  /// The page has a top and a bottom to go to.
  var ends = true
  let go: (String, UnitPoint) -> Void

  var body: some View {
    HeldMenu {
      if !all.isEmpty {
        Section {
          ForEach(all) { one in
            Button(one.name) { go(one.id, .top) }.badge(one.count)
              .accessibilityIdentifier("jump \(one.name)")
          }
        }
      }
      if ends {
        Button { go(Jump.top, .top) } label: { label("Scroll to the top", .toTop) }
          .accessibilityIdentifier("jump top")
        Button { go(Jump.bottom, .bottom) } label: { label("Scroll to the bottom", .toBottom) }
          .accessibilityIdentifier("jump bottom")
      }
    } label: {
      Glyph(.jump, 18).foregroundStyle(Tone.mutedForeground)
        .frame(width: 40, height: 40)
        .floating(in: Circle())
        .frame(width: 44, height: 44)
        .contentShape(.rect)
    }
    .menuOrder(.fixed)
    .buttonStyle(.plain)
    .accessibilityLabel("Jump in this list")
    .accessibilityIdentifier("jump")
    // Left of the plus, at its middle.
    .padding(.trailing, 20 + 60 + 6)
    .padding(.bottom, 12 + 8)
  }

  private func label(_ name: LocalizedStringKey, _ icon: Icon) -> some View {
    Label { Text(name) } icon: { icon.image() }
  }
}
