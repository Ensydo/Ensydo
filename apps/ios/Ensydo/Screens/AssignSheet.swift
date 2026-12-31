import EnsydoKit
import SwiftUI

/// Who does it: the people of its list, whoever has it ticked, and nobody. A pick closes it.
struct AssignSheet: View {
  let people: [Members.Person]
  /// Who has it now.
  let current: String?
  /// A selection's: no one is ticked.
  var many = false
  let pick: (String?) -> Void
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        VStack(spacing: 0) {
          ForEach(people) { person in
            row(name(person), on: !many && person.id == current, id: person.id) {
              Face(avatar: person.avatar, size: 28)
            }
          }
          row(String(localized: "task.unassigned"), on: !many && current == nil, id: nil) {
            Glyph(.nobody, 20).foregroundStyle(Tone.mutedForeground).frame(width: 28, height: 28)
          }
        }
        .padding(16)
      }
      .background(Tone.popover)
      .navigationTitle("Assignee")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Cancel") { dismiss() } }
    }
    .presentationDetents([.medium, .large])
  }

  private func name(_ person: Members.Person) -> String {
    person.me ? String(localized: "\(person.said) (you)") : person.said
  }

  private func row(_ name: String, on: Bool, id: String?, @ViewBuilder mark: () -> some View)
    -> some View
  {
    Button {
      pick(id)
      dismiss()
    } label: {
      HStack(spacing: 12) {
        mark()
        Text(name).type(Typography.row).foregroundStyle(Tone.foreground).lineLimit(1)
        Spacer(minLength: 0)
        if on { Glyph(.check, 18).foregroundStyle(Tone.primaryText) }
      }
      .frame(minHeight: 48)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
    .accessibilityIdentifier("assign \(id == nil ? "nobody" : name)")
  }
}
