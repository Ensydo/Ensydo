import EnsydoKit
import SwiftUI

// @feature:tasks.mentioned-in
/// What links to a task or note, from its card's menu; a tap opens that one instead.
struct MentionsSheet: View {
  let tasks: [Mentions.From]
  let pick: (String) -> Void
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVStack(spacing: 0) {
          ForEach(tasks) { row($0) }
        }
        .padding(16)
      }
      .background(Tone.popover)
      .navigationTitle("Mentioned in")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar { Button("Done") { dismiss() } }
    }
    .presentationDetents([.medium, .large])
    // The last one doesn't link to it any more.
    .onChange(of: tasks.isEmpty) { if tasks.isEmpty { dismiss() } }
  }

  private func row(_ task: Mentions.From) -> some View {
    let done = task.done && !task.note
    return Button {
      pick(task.id)
      dismiss()
    } label: {
      HStack(spacing: 12) {
        Group {
          if task.note {
            Glyph(.notes, 18).foregroundStyle(Tone.mutedForeground)
          } else {
            TaskBox(done: done, priority: 0)
          }
        }
        .frame(width: 28)
        VStack(alignment: .leading, spacing: 2) {
          Text(task.title.isEmpty ? String(localized: "Untitled") : task.title)
            .type(Typography.row).foregroundStyle(Tone.foreground).lineLimit(2)
          Text(task.listName).type(Typography.label).foregroundStyle(Tone.mutedForeground).lineLimit(1)
        }
        .multilineTextAlignment(.leading)
        Spacer(minLength: 0)
      }
      .padding(.vertical, 6)
      .frame(minHeight: 48)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityValue(task.note ? String(localized: "Note") : done ? String(localized: "Done") : "")
    .accessibilityIdentifier("mention \(task.title)")
  }
}
