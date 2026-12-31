import EnsydoKit
import SwiftUI

/// An answer's changes to tasks, written once confirmed.
// @feature:ask.changes
struct ProposedChanges: View {
  let talk: AskTalk
  let exchange: AskExchange
  let changes: AskChanges
  /// How many more it wanted to change.
  let more: Int

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      ChangeList(changes: changes)
      if more > 0 {
        Text("\(more) more not shown: at most 50 at a time. Ask again for the rest.")
          .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          .accessibilityIdentifier("ask changes more")
      }
      ChangeTrouble(changes: changes)
      if let written = changes.written {
        if !changes.failed {
          AskWords(String(localized: "Changed \(written) tasks"), id: "ask changed")
        }
      } else if changes.any {
        let ticked = changes.ticked
        WideButton(ticked > 0 ? "Change \(ticked) tasks" : "Pick what to change") {
          talk.change(exchange)
        }
        .disabled(ticked == 0 || !changes.open)
        .accessibilityIdentifier("ask change")
      }
    }
  }
}

/// "Undo last Ask change" for a day, then what it would put back, to be confirmed.
// @feature:ask.changes
struct UndoLastAsk: View {
  let talk: AskTalk

  var body: some View {
    if let undone = talk.undone {
      AskWords(String(localized: "Undid the change to \(undone) tasks"), id: "ask undone")
    }
    if let undo = talk.last {
      if talk.undoing {
        card(undo)
      } else {
        WideButton("Undo last Ask change", quiet: true) { talk.startUndo() }
          .accessibilityIdentifier("ask undo last")
      }
    }
  }

  private func card(_ undo: AskUndo) -> some View {
    let changes = undo.changes
    let when = Formats.shared.moment(Date(timeIntervalSince1970: Double(undo.at) / 1000))
    return AskCard(id: "ask undo") {
      AskWords(
        String(localized: "Undo the change of \(when)"), Typography.rowSemibold,
        ink: Tone.foreground, id: "ask undo heading"
      )
      .accessibilityAddTraits(.isHeader)
      if changes.any {
        ChangeList(changes: changes)
      } else {
        Text("Nothing to undo: these tasks are as they were, or gone.")
          .type(Typography.body).foregroundStyle(Tone.mutedForeground)
          .accessibilityIdentifier("ask undo nothing")
      }
      ChangeTrouble(changes: changes)
      AskButtons {
        WideButton("Cancel", quiet: true) { talk.cancelUndo() }.disabled(!changes.open)
          .accessibilityIdentifier("ask undo cancel")
        if changes.any {
          WideButton("Undo for \(changes.ticked) tasks") { talk.undo() }
            .disabled(changes.ticked == 0 || !changes.open)
            .accessibilityIdentifier("ask undo go")
        }
      }
    }
  }
}

/// What came of writing them, when it isn't simply done.
private struct ChangeTrouble: View {
  let changes: AskChanges

  var body: some View {
    if changes.stale {
      AskWords(
        String(
          localized:
            "Something changed in the meantime. Nothing was written yet: please check what’s ticked."
        ), ink: Tone.foreground, id: "ask changes stale")
    }
    if changes.failed {
      AskWords(
        String(localized: "Not everything could be saved."), ink: Tone.destructive,
        id: "ask changes failed")
    }
  }
}

/// Each task with who else sees it, a box per field, before → after, and what isn't offered with why.
private struct ChangeList: View {
  let changes: AskChanges

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      ForEach(Array(changes.tasks.enumerated()), id: \.offset) { at, task in
        VStack(alignment: .leading, spacing: 0) {
          Text(verbatim: task.title.isEmpty ? String(localized: "Untitled") : task.title)
            .type(Typography.rowSemibold).foregroundStyle(Tone.foreground)
            .accessibilityAddTraits(.isHeader)
          if let seen = seen(task) {
            Text(verbatim: seen).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
              .accessibilityIdentifier("ask change shared")
          }
          ForEach(Array(task.fields.enumerated()), id: \.offset) { i, field in
            AskTick(on: field.on, enabled: changes.open, id: "ask change \(field.after.id)") {
              changes.pick(at, i)
            } content: {
              words(field).type(Typography.row)
              if let why = why(field.why, field.along) {
                Text(verbatim: why).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
              }
            }
          }
          ForEach(task.left, id: \.self) { left in
            let why = why(left.why, 0) ?? ""
            Text(verbatim: left.why == "gone" ? why : "\(name(left.field)): \(why)")
              .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
              .padding(.vertical, 4)
          }
        }
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func seen(_ task: AskTaskChange) -> String? {
    if !task.people.isEmpty {
      return String(localized: "Shared with \(task.people.joined(separator: ", "))")
    }
    return task.list?.shared == true ? String(localized: "shared list") : nil
  }

  /// "Start: ~~Today~~ → Tomorrow", all of it: what others wrote in a shared list can lead the
  /// model.
  private func words(_ field: AskFieldChange) -> Text {
    let name = Text(verbatim: "\(name(field.after.id)): ").foregroundStyle(Tone.mutedForeground)
    let before = Text(verbatim: held(field.before)).strikethrough()
      .foregroundStyle(Tone.mutedForeground)
    let arrow = Text(verbatim: " → ").foregroundStyle(Tone.mutedForeground)
    let after = Text(verbatim: held(field.after)).foregroundStyle(Tone.foreground)
    return Text("\(name)\(before)\(arrow)\(after)")
  }

  private func name(_ field: String) -> String {
    switch field {
    case "title": String(localized: "Title")
    case "done": Self.done
    case "start": String(localized: "Start")
    case "deadline": String(localized: "Deadline")
    case "priority": String(localized: "Priority")
    case "tags": String(localized: "Tags")
    default: String(localized: "List")
    }
  }

  /// A task's state, where "Done" elsewhere closes something.
  private static var done: String { String(localized: "ask.done", defaultValue: "Done") }

  /// What a field holds.
  private func held(_ held: AskHeld) -> String {
    switch held {
    case .title(let title): title.isEmpty ? String(localized: "Untitled") : title
    case .done(let done): done ? Self.done : String(localized: "Open")
    case .start(let due), .deadline(let due):
      due.map { Words.ask($0.date, $0.time) } ?? String(localized: "None")
    case .priority(let level): Words.priority(level)
    case .tags(let tags):
      tags.isEmpty ? String(localized: "None") : tags.map { "#\($0)" }.joined(separator: " ")
    case .list(let list): Words.ask(list)
    }
  }

  /// What's special about a field, or why it isn't offered (the core's `Why`).
  private func why(_ why: String?, _ along: Int) -> String? {
    switch why {
    case "series": String(localized: "Repeats: the whole series moves")
    case "along": String(localized: "Its \(along) subtasks go along")
    case "sharing": String(localized: "Into a list other people see: tick it to move")
    case "changed": String(localized: "Changed since: ticked, that change is overwritten")
    case "repeats": String(localized: "Repeats: check it off yourself")
    case "note": String(localized: "A note has no checkbox")
    case "subtask": String(localized: "A subtask moves with its task")
    case "gone": String(localized: "It’s gone")
    default: nil
    }
  }
}
