import SwiftUI

/// The keys of a connected keyboard. A new one is a line here and one in the kit's `KeyMap`.
// @feature:keys.shortcuts-dialog
struct KeysSheet: View {
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 24) {
        Text("Keyboard shortcuts").type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
          .accessibilityAddTraits(.isHeader)
          .accessibilityIdentifier("keys")
        group("Anywhere") {
          KeyLine("New task", ["T"])
          KeyLine("New task below the open one", ["T"])
          KeyLine("New task in the Inbox", ["I"])
          KeyLine("New note", ["N"])
          KeyLine("New routine", ["H"])
          KeyLine("New section at the end (no task open)", ["S"])
          KeyLine("Filter the tasks shown", ["F"])
          KeyLine("Show the list as a list", ["L"])
          KeyLine("Show the list as a board", ["B"])
          KeyLine("Search", ["/"], ["⌘", "K"])
          KeyLine("Open Settings", ["⌘", ","])
          KeyLine("Undo the last change (while its Undo shows)", ["⌘", "Z"])
          KeyLine("Close the open task or new task, clear the selection", ["esc"])
          KeyLine("Show this overview", ["?"])
        }
        group("Upcoming") {
          KeyLine("Day", ["1"], ["D"])
          KeyLine("Week", ["2"], ["W"])
          KeyLine("Month", ["3"], ["M"])
          KeyLine("3 days", ["4"], ["X"])
          KeyLine("List", ["5"], ["A"])
          KeyLine("Later", ["J"], ["→"])
          KeyLine("Earlier", ["K"], ["←"])
          KeyLine("plan.mode", ["P"])
          KeyLine("Show in calendar", ["L"])
        }
        group("Tasks") {
          KeyLine("Confirm the title", ["⏎"])
          KeyLine("Add the new task and write the next one below", ["⇧", "⏎"])
          KeyLine("From the title to the description", ["⇥"])
          KeyLine("New task: keep the marked word at the cursor as text", ["⌥", "⏎"])
          KeyLine("Save and close the task being edited", ["⌘", "⏎"])
          KeyLine("Complete the open task, or reopen it", ["C"])
          KeyLine("Set the open task’s date to today", ["S"])
          KeyLine("Set the open task’s date to tomorrow", ["⇧", "S"])
          KeyLine(
            "Set the open task’s priority (0 none, 1 low, 2 medium, 3 high)", ["0"], ["1"], ["2"], ["3"])
          KeyLine("Move the open task to a list", ["M"])
        }
        group("On the open task") {
          KeyLine("Add a subtask", ["A"])
          KeyLine("Make a checklist", ["X"])
          KeyLine("Tags", ["#"])
          KeyLine("Add a comment", ["R"])
          KeyLine("Attach a file", ["U"])
          KeyLine("Drawing", ["⇧", "U"])
          KeyLine("This evening", ["E"])
          KeyLine("When", ["W"])
          KeyLine("Deadline", ["⇧", "W"])
          KeyLine("Assign", ["@"])
          KeyLine("Pin", ["P"])
          KeyLine("Copy link", ["⇧", "L"])
          KeyLine("Duplicate", ["D"])
          KeyLine("Won’t do", ["⇧", "C"])
          KeyLine("Follow", ["⇧", "F"])
          KeyLine("Activity", ["⇧", "A"])
          KeyLine("Turn into a note", ["⇧", "N"])
          KeyLine("Delete", ["⌦"])
        }
      }
      .padding(.horizontal, 20).padding(.top, 28).padding(.bottom, 24)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .presentationDetents([.large])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
  }

  private func group<Lines: View>(
    _ name: LocalizedStringKey, @ViewBuilder lines: () -> Lines
  ) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(name).type(Typography.label).foregroundStyle(Tone.mutedForeground)
        .accessibilityAddTraits(.isHeader)
        .padding(.bottom, 2)
      lines()
    }
  }
}

/// What a key does, and the key; several ways to press it beside each other.
private struct KeyLine: View {
  let does: LocalizedStringKey
  let ways: [[String]]
  @Environment(\.dynamicTypeSize) private var size

  init(_ does: LocalizedStringKey, _ ways: [String]...) {
    self.does = does
    self.ways = ways
  }

  var body: some View {
    // In large text the words have the width to themselves.
    let layout =
      size.isAccessibilitySize
      ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8)) : AnyLayout(HStackLayout(spacing: 16))
    layout {
      Text(does).type(Typography.row).foregroundStyle(Tone.foreground)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
      HStack(spacing: 10) {
        ForEach(ways, id: \.self) { way in
          HStack(spacing: 3) { ForEach(way, id: \.self) { cap($0) } }
        }
      }
      .accessibilityHidden(true)
    }
    .frame(minHeight: 40)
    .accessibilityElement(children: .combine)
    .accessibilityValue(Text(verbatim: ways.map { $0.map(Self.spoken).joined(separator: " ") }.joined(separator: ", ")))
  }

  private func cap(_ key: String) -> some View {
    Text(verbatim: key).type(Typography.label).foregroundStyle(Tone.foreground)
      .padding(.horizontal, 7)
      .frame(minWidth: 28, minHeight: 28)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.row, style: .continuous))
  }

  /// Signs VoiceOver has no word for, or another.
  private static func spoken(_ key: String) -> String {
    switch key {
    case "⌘": String(localized: "Command")
    case "⇧": String(localized: "Shift")
    case "⌥": String(localized: "Option")
    case "⏎": String(localized: "Return")
    case "⇥": String(localized: "Tab")
    case "esc": String(localized: "Escape")
    case "⌦": String(localized: "Forward delete")
    case "→": String(localized: "Right arrow")
    case "←": String(localized: "Left arrow")
    case "/": String(localized: "Slash")
    case ",": String(localized: "Comma")
    case "?": String(localized: "Question mark")
    case "#": String(localized: "Number sign")
    case "@": String(localized: "At sign")
    default: key
    }
  }
}
