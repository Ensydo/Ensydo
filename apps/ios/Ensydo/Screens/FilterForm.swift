import EnsydoKit
import SwiftUI

// @feature:views.saved-filters
/// A new saved filter, or one's edit (Android's FilterEditor.kt): its icon and name, then a row of
/// chips for each thing its tasks can be chosen by. A row with nothing chosen doesn't restrict; the
/// rows together all have to match.
struct FilterForm: View {
  private enum Part: Hashable { case icon }

  @State private var editor: FilterEditor
  @State private var path: [Part] = []
  @State private var saving = false
  /// The name of a new one was given the keyboard.
  @State private var began = false
  @FocusState private var typing: Bool
  @State private var describing = false
  @Environment(\.dismiss) private var dismiss
  private let id: String?
  private let details: String
  /// A new one's id.
  private let made: (String) -> Void

  /// `details`: the description of the one edited.
  init(
    session: Session, id: String? = nil, details: String = "",
    made: @escaping (String) -> Void = { _ in }
  ) {
    self.id = id
    self.details = details
    self.made = made
    _editor = State(initialValue: FilterEditor(session))
  }

  var body: some View {
    NavigationStack(path: $path) {
      Group {
        if let page = editor.page {
          main(page).onAppear { if id == nil, !began { (typing, began) = (true, true) } }
        } else {
          Color.clear
        }
      }
      .background(Tone.background)
      .navigationTitle(id == nil ? "New filter" : "Edit filter")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
      }
      .navigationDestination(for: Part.self) { _ in
        ScrollView {
          IconChooser(picked: editor.page?.icon, color: Tone.foreground) {
            editor.change(.icon($0))
          }
          .padding(16)
        }
        .scrollDismissesKeyboard(.interactively)
        .background(Tone.background)
        .navigationTitle("Icon")
        .navigationBarTitleDisplayMode(.inline)
      }
    }
    .presentationDetents([.large])
    .presentationDragIndicator(.visible)
    .interactiveDismissDisabled(editor.changed)
    .unsaved(editor.changed)
    .onAppear {
      editor.start(id, details: details)
      if editor.missing { dismiss() }
    }
  }

  private func main(_ page: FilterEditor.Page) -> some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 20) {
        named(page)
        Text(
          "Everything picked has to match; within a row, any choice does. Rows left empty don’t restrict."
        )
        .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        .fixedSize(horizontal: false, vertical: true)
        rules(page)
      }
      .padding(16)
      .frame(maxWidth: .infinity, alignment: .leading)
    }
    .scrollDismissesKeyboard(.interactively)
    .safeAreaInset(edge: .bottom) {
      WideButton(id == nil ? "Create filter" : "Save") { save() }
        .disabled(!editor.canSave || saving)
        .accessibilityIdentifier("save filter")
        .padding(.horizontal, 16).padding(.vertical, 12)
        .background(Tone.background)
    }
    .animation(.snappy, value: page)
    .sensoryFeedback(.selection, trigger: page)
  }

  @ViewBuilder private func named(_ page: FilterEditor.Page) -> some View {
    HStack(spacing: 8) {
      Button {
        // Left up, the keyboard would come back with the form and cover its button.
        (typing, describing) = (false, false)
        path = [.icon]
      } label: {
        ListIconView(icon: page.icon, color: Tone.foreground, size: 22)
          .frame(width: 48, height: 48)
          .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
          .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityLabel("Icon")
      .accessibilityIdentifier("filter icon")
      TextField("Name", text: $editor.name, prompt: .quiet("Filter name"))
        .type(Typography.titleInput)
        .focused($typing)
        .submitLabel(.done)
        .onChange(of: editor.name) { old, new in
          // A longer one from elsewhere is kept, it only can't grow.
          let most = max(page.nameMax, old.count)
          if new.count > most { editor.name = String(new.prefix(most)) }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 48)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
        .accessibilityIdentifier("filter name")
    }
    // @feature:notes.list-description
    if id != nil {
      NoteEditor(
        text: $editor.details, writing: $describing, prompt: "Add a description",
        name: "filter description", style: Typography.input
      )
      .padding(.horizontal, 12).padding(.vertical, 8)
      .frame(minHeight: 44)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
    }
  }

  @ViewBuilder private func rules(_ page: FilterEditor.Page) -> some View {
    rule("Tags") {
      if page.tags.isEmpty {
        Text("No tags yet").type(Typography.body).foregroundStyle(Tone.mutedForeground)
      }
      Flow(spacing: 6) {
        ForEach(page.tags) { tag in
          chip(tag.tag, tag.on, "filter tag \(tag.tag)", tap: { editor.change(.tag(tag.tag)) }) {}
        }
      }
      if page.asksAll {
        Picker("Tags", selection: Binding { page.draft.tagsAll } set: { editor.change(.tagsAll($0)) }) {
          Text("Any of them").tag(false)
          Text("All of them").tag(true)
        }
        .pickerStyle(.segmented)
      }
    }
    rule("Lists") {
      Flow(spacing: 6) {
        ForEach(page.lists) { list in
          chip(
            list.inbox ? String(localized: "Inbox") : Words.name(list.name), list.on,
            "filter list \(list.name)", tap: { editor.change(.list(list.id)) }
          ) {
            ListIconView(
              icon: list.icon,
              color: list.on
                ? Tone.stateForeground : list.inbox ? Tone.inbox : Tone.list(list.color), size: 16)
          }
        }
      }
    }
    rule("Priority") {
      Flow(spacing: 6) {
        ForEach([3, 2, 1, 0], id: \.self) { level in
          let on = page.draft.priorities.contains(level)
          chip(
            level == 0 ? String(localized: "No priority") : Words.priority(level), on,
            "filter priority \(level)", tap: { editor.change(.priority(level)) }
          ) {
            Glyph(.flag, 16).foregroundStyle(
              on ? Tone.stateForeground : Tone.priority(level) ?? Tone.mutedForeground)
          }
        }
      }
    }
    rule("Start date") { days(page.start, .start) }
    rule("Deadline") { days(page.deadline, .deadline) }
    rule("Assigned to") {
      Flow(spacing: 6) {
        ForEach(page.assignees) { one in
          chip(
            Self.name(one), one.pick != nil, "filter assignee \(one.who)",
            tap: { editor.change(.assignee(one.who)) }
          ) {}
        }
      }
    }
    rule("Status") {
      Picker("Status", selection: Binding { page.draft.status } set: { editor.change(.status($0)) }) {
        Text("Open").tag("open")
        Text("Completed").tag("done")
        Text("filter.wontdo").tag("wontdo")
        Text("All").tag("all")
      }
      .pickerStyle(.segmented)
    }
  }

  private func days(_ days: [FilterEditor.Page.Day], _ rule: FilterEditor.Change.Rule) -> some View {
    Flow(spacing: 6) {
      ForEach(days) { day in
        chip(
          Self.name(day), day.on, "filter \(rule.rawValue) \(day.date)",
          tap: { editor.change(.date(rule, day.date)) }
        ) {}
      }
    }
  }

  private static func name(_ day: FilterEditor.Page.Day) -> String {
    switch day.date {
    case "overdue": String(localized: "Overdue")
    case "today": String(localized: "Today")
    case "tomorrow": String(localized: "Tomorrow")
    case "next7": String(localized: "Next 7 days")
    case "later": String(localized: "Later")
    case "any": String(localized: "Any date")
    default: String(localized: "No date")
    }
  }

  private static func name(_ one: FilterEditor.Page.Assignee) -> String {
    let without = one.pick == .without
    return if one.who == "me" {
      without ? String(localized: "Not me") : String(localized: "Me")
    } else {
      without ? String(localized: "filter.assigned") : String(localized: "filter.unassigned")
    }
  }

  private func rule(_ name: LocalizedStringKey, @ViewBuilder _ choices: () -> some View) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(name).type(Typography.label).foregroundStyle(Tone.mutedForeground)
        .accessibilityAddTraits(.isHeader)
      choices()
    }
  }

  private func chip(
    _ name: String, _ on: Bool, _ id: String, tap: @escaping () -> Void,
    @ViewBuilder icon: () -> some View
  ) -> some View {
    Button(action: tap) {
      HStack(spacing: 6) {
        icon()
        Text(verbatim: name).type(Typography.row).lineLimit(1)
      }
      .foregroundStyle(on ? Tone.stateForeground : Tone.foreground)
      .padding(.horizontal, 12)
      .frame(minHeight: 34)
      .background(on ? Tone.state : Tone.fillQuiet, in: .capsule)
      // 44 to the finger, with the space to the next line.
      .padding(.vertical, 5)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityAddTraits(on ? .isSelected : [])
    .accessibilityIdentifier(id)
  }

  private func save() {
    guard !saving else { return }
    NoteEditor.settle()
    saving = true
    Task {
      if let saved = await editor.save() {
        if id == nil { made(saved) }
        dismiss()
      }
      saving = false
    }
  }
}
