import EnsydoKit
import SwiftUI

/// Where the open task can go, asked for with a key: its own list's sections and the other lists.
struct TaskMoveSheet: View {
  let card: TaskCard
  /// To a list, or to a section of its own.
  let move: (String, String?) -> Void
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        if !card.sections.isEmpty {
          name(Text(verbatim: card.row.listName))
          ForEach(card.sections) { section in
            Pick(name: section.name, on: section.id == card.section?.id) {
              move(card.row.listId, section.id)
              dismiss()
            }
          }
        }
        name(Text("Move to")).padding(.top, card.sections.isEmpty ? 0 : 16)
        ForEach((session.browse.shown.model?.places ?? []).filter { $0.id != card.row.listId }) { place in
          Pick(name: place.name, on: false) {
            dismiss()
            move(place.id, nil)
          }
        }
      }
      .padding(.horizontal, 16).padding(.top, 28).padding(.bottom, 12)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
  }

  private func name(_ text: Text) -> some View {
    text.type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
      .accessibilityAddTraits(.isHeader)
      .padding(.horizontal, 4).padding(.bottom, 8)
  }
}
