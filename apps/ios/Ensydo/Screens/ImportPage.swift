import EnsydoKit
import SwiftUI
import UniformTypeIdentifiers

extension ImportSource {
  /// Its page.
  var page: SettingsPage {
    switch self {
    case .ticktick: .ticktick
    case .google: .google
    case .keep: .keep
    case .todoist: .todoist
    case .ics: .ics
    case .pasted: .pasted
    }
  }
}

/// Settings › Import: where tasks can come from, each its own page.
struct ImportPage: View {
  var body: some View {
    SettingsGroup {
      ForEach(ImportSource.allCases) { source in
        NavigationLink(value: source.page) {
          Text(verbatim: source.page.name).foregroundStyle(Tone.foreground)
        }
        .accessibilityIdentifier("import \(source.rawValue)")
      }
    }
  }
}

/// One source's page.
struct ImportSourcePage: View {
  let source: ImportSource
  /// Out of Settings to a list.
  let open: (Browse.Place) -> Void
  @Environment(Session.self) private var session

  var body: some View {
    List {
      switch source {
      case .pasted: PastedImport(importer: session.importer)
      case .todoist: TodoistImport(importer: session.importer)
      case .keep: KeepImport(importer: session.importer, open: open)
      default: FileImport(source: source, importer: session.importer)
      }
    }
    .settingsList()
    .scrollDismissesKeyboard(.interactively)
    .unsaved(source == .pasted && !session.importer.text.isEmpty)
    // The page's, not a row's: those go as they scroll away.
    .onDisappear { if source == .keep { session.importer.closeKeep() } }
  }
}

// MARK: Files

/// The file, what couldn't be read in it, how the import goes, then what was found: with Import,
/// the names that clash, and every list by folder with what happens to it.
private struct FileImport: View {
  let source: ImportSource
  let importer: Importer
  @State private var choosing = false

  /// Another source's while this page only just opens.
  private var picked: Importer.Picked? { importer.picked.flatMap { $0.source == source ? $0 : nil } }
  private var busy: Bool { importer.running != nil || picked?.reading == true }

  var body: some View {
    SettingsGroup {
      WideButton(picked?.reading == true ? "Reading…" : "Choose…", quiet: found != nil) {
        choosing = true
      }
      .disabled(busy)
      .accessibilityIdentifier("import file")
      .padding(.vertical, 6)
      .fileImporter(
        isPresented: $choosing, allowedContentTypes: types,
        allowsMultipleSelection: source == .ics
      ) { result in
        if let urls = try? result.get() { open(urls) }
      }
      .task {
        importer.show(source)
        if let file = Launch.importFile {
          await Launch.full()
          open([URL(filePath: file)])
        }
      }
      ForEach(problems, id: \.self) { SettingsNote($0, bad: true) }
      ImportEnd(importer: importer, source: source)
    }
    if let found {
      SettingsGroup(
        hint: source == .ticktick
          ? "TickTick’s backup doesn’t say which lists are archived or which tasks are pinned. Choose below what happens to each list."
          : nil
      ) {
        FoundTasks(
          lists: found.lists.count, tasks: found.tasks, clashes: !clashes.isEmpty,
          running: importer.running != nil, off: busy || picked?.any != true
        ) {
          Task { await importer.importFiles(personal: String(localized: "Personal")) }
        }
        ForEach(clashes) { clash in
          ClashRow(name: clash.name, merge: picked?.merge.contains(clash.key) == true) {
            importer.merge(clash.key, $0)
          }
          .disabled(busy)
        }
      }
      ForEach(found.folders) { folder in
        if let name = folder.name {
          SettingsGroup(verbatim: name) { rows(folder, found) }
        } else {
          SettingsGroup("Lists") { rows(folder, found) }
        }
      }
    }
  }

  private var found: FoundInFile? { picked?.found.flatMap { $0.lists.isEmpty ? nil : $0 } }
  private var clashes: [FoundInFile.Clash] { picked?.clashes ?? [] }

  private func open(_ urls: [URL]) { Task { await importer.open(urls, source) } }

  private var types: [UTType] {
    switch source {
    case .ticktick: [.commaSeparatedText, .plainText]
    case .google: [.zip, .json]
    default: [.calendarEvent]
    }
  }

  private func rows(_ folder: FoundInFile.Folder, _ found: FoundInFile) -> some View {
    ForEach(folder.lists, id: \.self) { at in
      let list = found.lists[at]
      HStack(spacing: 12) {
        HStack(spacing: 8) {
          if let icon = list.icon.flatMap(ListIcon.init(stored:)) {
            ListIconView(icon: icon, color: Tone.foreground)
          }
          VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: list.name).foregroundStyle(Tone.foreground)
            Text("\(list.tasks) tasks").type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        Picker(selection: choice(at)) {
          Text("Keep").tag(ListChoice.keep)
          Text("Omit").tag(ListChoice.omit)
          Text("Archive").tag(ListChoice.archive)
        } label: {
          Text(verbatim: list.name)
        }
        .labelsHidden().fixedSize().disabled(busy)
      }
    }
  }

  private func choice(_ at: Int) -> Binding<ListChoice> {
    Binding {
      picked.flatMap { $0.choices.indices.contains(at) ? $0.choices[at] : nil } ?? .keep
    } set: {
      importer.choose($0, for: at)
    }
  }

  /// Each said once. A Takeout's other files say nothing while its tasks were found.
  private var problems: [String] {
    guard let read = picked?.found, !read.errors.isEmpty else { return [] }
    switch source {
    case .ticktick:
      return [
        String(
          localized:
            "That doesn’t look like a TickTick backup (a CSV file from Settings → Account → Generate backup)."
        )
      ]
    case .google:
      return read.lists.isEmpty
        ? [
          String(
            localized:
              "That doesn’t look like a Google Tasks export (the zip from takeout.google.com with Tasks selected)."
          )
        ] : []
    default:
      return read.errors.reduce(into: []) { all, problem in
        let words =
          problem.error == "noTasks"
          ? String(localized: "\(problem.file) has no tasks, only events.")
          : String(localized: "\(problem.file) isn’t an iCalendar file (.ics).")
        if !all.contains(words) { all.append(words) }
      }
    }
  }
}

// MARK: Todoist

/// The token typed here is used for one read, straight from this phone, and kept nowhere.
private struct TodoistImport: View {
  let importer: Importer
  @State private var token = ""
  @FocusState private var focus: String?

  var body: some View {
    SettingsGroup {
      VStack(alignment: .leading, spacing: 12) {
        FormField("API token", $token, .secret, id: "todoist token", focus: $focus)
        WideButton(
          importer.readingTodoist ? "Reading…" : "Read from Todoist", quiet: importer.todoist != nil
        ) { read() }
        .disabled(
          token.allSatisfy(\.isWhitespace) || importer.readingTodoist || importer.running != nil
        )
        .accessibilityIdentifier("todoist read")
      }
      .padding(.vertical, 6)
      if let problem { SettingsNote(problem, bad: true) }
      ImportEnd(importer: importer, source: .todoist)
    }
    if let found = importer.todoist {
      SettingsGroup {
        FoundTasks(
          lists: found.lists, tasks: found.tasks, clashes: !found.clashes.isEmpty,
          running: importer.running != nil, off: importer.running != nil
        ) {
          Task { await importer.importTodoist() }
        }
        ForEach(found.clashes) { clash in
          ClashRow(name: clash.name, merge: importer.todoistMerge.contains(clash.key)) {
            importer.mergeTodoist(clash.key, $0)
          }
          .disabled(importer.running != nil)
        }
      }
    }
  }

  private func read() {
    focus = nil
    Task { if await importer.readTodoist(token: token) { token = "" } }
  }

  private var problem: String? {
    switch importer.todoistProblem {
    case nil: nil
    case .refused:
      String(
        localized:
          "Todoist didn’t accept this token. Copy it again from Settings → Integrations → Developer."
      )
    case .status(let status): String(localized: "Couldn’t read from Todoist: HTTP \(String(status)).")
    case .unreachable:
      String(localized: "Couldn’t reach Todoist. Check your connection and try again.")
    }
  }
}

// MARK: Pasted text

/// One task per line, read by the core as it's typed; below it what that makes, and where it goes:
/// a new list, or one here.
private struct PastedImport: View {
  let importer: Importer
  /// The list it goes into; nil: a new one.
  @State private var target: String?
  @State private var name = ""
  @FocusState private var focus: String?

  var body: some View {
    SettingsGroup {
      TextEditor(text: Binding { importer.text } set: { importer.type($0) })
        .font(.system(.callout, design: .monospaced))
        .autocorrectionDisabled()
        .textInputAutocapitalization(.never)
        .scrollContentBackground(.hidden)
        .focused($focus, equals: "text")
        .frame(height: 180)
        .overlay(alignment: .topLeading) {
          if importer.text.isEmpty {
            Text("Paste here").foregroundStyle(Tone.mutedForeground)
              .padding(.horizontal, 5).padding(.vertical, 8).allowsHitTesting(false)
              .accessibilityHidden(true)
          }
        }
        .padding(8)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
        .padding(.vertical, 6)
        .accessibilityLabel("Text or Markdown")
        .accessibilityIdentifier("import text")
        .task { if let text = Launch.importText { importer.type(text) } }
      ImportEnd(importer: importer, source: .pasted)
    }
    if let pasted = importer.pasted {
      SettingsGroup {
        VStack(alignment: .leading, spacing: 12) {
          Text(verbatim: summary(pasted)).foregroundStyle(Tone.foreground)
          if pasted.count > 0 {
            WideButton(importer.running != nil ? "Importing…" : "Add \(pasted.count) tasks") {
              start(pasted)
            }
            .disabled(importer.running != nil)
            .accessibilityIdentifier("import start")
          }
        }
        .padding(.vertical, 6)
        if pasted.count > 0 {
          Picker("Add to", selection: Binding { into(pasted)?.id } set: { target = $0 }) {
            Text("New list").tag(String?.none)
            ForEach(pasted.lists) { Text(verbatim: called($0)).tag(Optional($0.id)) }
          }
          .accessibilityIdentifier("import target")
          if into(pasted) == nil {
            HStack(spacing: 12) {
              Text("Name").foregroundStyle(Tone.foreground)
              TextField("Name", text: $name, prompt: Text(verbatim: fallback(pasted)))
                .multilineTextAlignment(.trailing)
                .submitLabel(.done)
                .focused($focus, equals: "name")
                .accessibilityIdentifier("import name")
            }
          }
        }
      }
      if pasted.count > 0 {
        SettingsGroup {
          ForEach(Array(pasted.rows.enumerated()), id: \.offset) { PastedRow(row: $0.element) }
        }
        .environment(\.defaultMinListRowHeight, 32)
      }
    }
  }

  private func summary(_ pasted: PastedTasks) -> String {
    if pasted.count == 0 { return String(localized: "No tasks in this text yet.") }
    let tasks = String(localized: "\(pasted.count) tasks")
    return pasted.sections == 0
      ? tasks : tasks + " · " + String(localized: "\(pasted.sections) sections")
  }

  /// A list that went meanwhile: a new one again.
  private func into(_ pasted: PastedTasks) -> PastedTasks.Target? {
    pasted.lists.first { $0.id == target }
  }

  private func called(_ list: PastedTasks.Target) -> String {
    list.name.isEmpty ? String(localized: "Untitled") : list.name
  }

  /// The new list's name when none is typed.
  private func fallback(_ pasted: PastedTasks) -> String {
    pasted.title ?? String(localized: "Imported")
  }

  private func start(_ pasted: PastedTasks) {
    focus = nil
    let typed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    let new = typed.isEmpty ? fallback(pasted) : typed
    let list = into(pasted)
    Task {
      await importer.importPasted(target: list?.id, name: new, into: list.map(called) ?? new)
    }
  }
}

/// A task as the text reads: its section above the first of it, a subtask further in.
private struct PastedRow: View {
  let row: PastedTasks.Row

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      if let section = row.section {
        Text(verbatim: section).type(Typography.label).foregroundStyle(Tone.mutedForeground)
          .padding(.top, 8)
      }
      HStack(alignment: .firstTextBaseline, spacing: 8) {
        Group {
          if row.done {
            Circle().fill(Tone.mutedForeground.opacity(0.4))
          } else {
            Circle().strokeBorder(Tone.mutedForeground.opacity(0.5))
          }
        }
        .frame(width: 12, height: 12)
        .alignmentGuide(.firstTextBaseline) { $0[.bottom] - 1 }
        .accessibilityHidden(true)
        Text(verbatim: row.title).type(Typography.body).strikethrough(row.done)
          .foregroundStyle(row.done ? Tone.mutedForeground : Tone.foreground)
          .accessibilityValue(row.done ? Text("notice.done") : Text(verbatim: ""))
        if !facts.isEmpty {
          Text(verbatim: facts).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        }
      }
      .padding(.leading, CGFloat(row.depth) * 20)
    }
    .accessibilityElement(children: .combine)
  }

  private var facts: String {
    var words: [String] = []
    if let start = row.start {
      words.append(Words.dayName(start.date, days: start.days))
      if let time = start.time { words.append(Words.time(time)) }
    }
    words += row.tags.map { "#\($0)" }
    if row.priority > 0 { words.append(String(repeating: "!", count: row.priority)) }
    return words.joined(separator: " ")
  }
}

// MARK: Shared

/// What was found, and the button that imports it.
private struct FoundTasks: View {
  let lists: Int
  let tasks: Int
  /// Lists here have the same names.
  let clashes: Bool
  let running: Bool
  let off: Bool
  let start: () -> Void
  private var lots: String { String(localized: "\(lists) lists") }
  private var all: String { String(localized: "\(tasks) tasks") }

  var body: some View {
    VStack(alignment: .leading, spacing: 12) {
      VStack(alignment: .leading, spacing: 2) {
        Text("Found \(lots) with \(all).").type(Typography.rowMedium).foregroundStyle(Tone.foreground)
        .accessibilityIdentifier("import found")
        if clashes {
          Text(
            "You already have lists with these names. Add the tasks to yours, or keep both?"
          )
          .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        }
      }
      WideButton(running ? "Importing…" : "Import (button)", action: start)
        .disabled(off)
        .accessibilityIdentifier("import start")
    }
    .padding(.vertical, 6)
  }
}

/// A name that's here already: both kept, or its tasks added to the one here.
// @feature:import.merge-choice
private struct ClashRow: View {
  let name: String
  let merge: Bool
  let take: (Bool) -> Void

  var body: some View {
    Picker(selection: Binding { merge } set: { take($0) }) {
      Text("Keep both").tag(false)
      Text("Add to mine").tag(true)
    } label: {
      Text(verbatim: name).foregroundStyle(Tone.foreground)
    }
  }
}

/// How far the import under way is, or how the last one from here ended.
// @feature:import.progress
struct ImportEnd: View {
  let importer: Importer
  let source: ImportSource

  var body: some View {
    if let running = importer.running, running.source == source {
      VStack(alignment: .leading, spacing: 8) {
        HStack {
          Text(running.files ? "Pictures and files" : "Importing…")
            .type(Typography.rowMedium).foregroundStyle(Tone.foreground)
          Spacer(minLength: 0)
          Text("\(running.done) of \(running.total)").monospacedDigit()
            .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        }
        ProgressView(
          value: Double(min(running.done, running.total)), total: Double(max(running.total, 1))
        )
        .tint(Tone.primary)
      }
      .padding(.vertical, 6)
      .accessibilityElement(children: .combine)
    } else if let ended = importer.ended, ended.source == source {
      SettingsNote(words(ended), bad: ended.error != nil)
        .accessibilityIdentifier("import ended")
    }
  }

  private func words(_ ended: Importer.Ended) -> String {
    if let error = ended.error {
      return String(localized: "The import stopped: \(error). What was imported so far stays.")
    }
    if ended.source == .keep { return ended.keepWords }
    let tasks = String(localized: "\(ended.tasks) tasks")
    if let into = ended.into { return String(localized: "Added \(tasks) to \(into).") }
    let lists = String(localized: "\(ended.lists) new lists")
    return String(localized: "Imported: \(lists), \(tasks).")
  }
}
