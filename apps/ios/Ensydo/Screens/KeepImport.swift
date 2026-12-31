import EnsydoKit
import SwiftUI
import UniformTypeIdentifiers

/// Google Keep (KeepImport.svelte): the Takeout, what couldn't be read of it and how the import goes;
/// then what was found, with Bring them in, and what stays out, with why. That's still there once
/// the notes are in.
// @feature:import.google-keep
struct KeepImport: View {
  let importer: Importer
  /// To the list the notes went into.
  let open: (Browse.Place) -> Void
  @Environment(Session.self) private var session
  @State private var choosing = false

  private var keep: Importer.Keep { importer.keep }
  private var busy: Bool { importer.running != nil || keep.reading }

  var body: some View {
    SettingsGroup(
      hint: cutOff
        ? "The last import didn’t finish. Choose the same file again to bring in the rest. What’s here already isn’t added again."
        : nil
    ) {
      WideButton(keep.reading ? "Reading…" : "Choose…", quiet: quiet) { choosing = true }
        .disabled(busy)
        .accessibilityIdentifier("import file")
        .padding(.vertical, 6)
        .fileImporter(
          isPresented: $choosing, allowedContentTypes: [.zip, .json], allowsMultipleSelection: true
        ) { result in
          if let urls = try? result.get() { read(urls) }
        }
        .task {
          importer.lookForCutOff()
          if let file = Launch.importFile {
            await Launch.full()
            read([URL(filePath: file)])
          }
        }
      ForEach(problems, id: \.self) { SettingsNote($0, bad: true) }
      ImportEnd(importer: importer, source: .keep)
      if let list = came.flatMap({ session.browse.shown.model?.anyPlace($0) }) {
        WideButton("Open the list") { open(list) }
          .accessibilityIdentifier("import open")
          .padding(.vertical, 6)
      }
    }
    if let found {
      SettingsGroup(
        hint:
          "It only adds. Your notes in Keep stay where they are, and what Ensydo already has isn’t touched."
      ) {
        VStack(alignment: .leading, spacing: 12) {
          Text("\(found.count) notes found").type(Typography.rowMedium)
            .foregroundStyle(Tone.foreground)
            .accessibilityIdentifier("import found")
          WideButton("Bring them in") { Task { await importer.importKeep() } }
            .disabled(busy)
            .accessibilityIdentifier("import start")
        }
        .padding(.vertical, 6)
        ForEach(counts(found).filter { $0.count > 0 }, id: \.name) {
          KeepCount(name: $0.name, count: $0.count)
        }
      }
    }
    if let left = keep.found?.left.filter({ $0.words != nil }), !left.isEmpty {
      SettingsGroup("What stays out") {
        ForEach(left, id: \.why) { KeepCount(name: $0.words ?? "", names: $0.some, count: $0.count) }
      }
    }
  }

  private var found: FoundInKeep? { keep.sent ? nil : keep.found.flatMap { $0.count > 0 ? $0 : nil } }

  private var cutOff: Bool { importer.keepCutOff && !busy && ended == nil && keep.found == nil }
  private var ended: Importer.Ended? { importer.ended.flatMap { $0.source == .keep ? $0 : nil } }
  private var came: String? { ended?.error == nil ? ended?.list : nil }
  /// Another button is the next step: Bring them in, then Open the list.
  private var quiet: Bool { ended.map { $0.error == nil } ?? ((keep.found?.count ?? 0) > 0) }

  private func read(_ urls: [URL]) {
    let words = KeepWords(
      list: "Google Keep", archive: String(localized: "Google Keep archive"),
      picture: String(localized: "Picture"))
    Task { await importer.openKeep(urls, words) }
  }

  /// Each said once.
  private var problems: [String] {
    keep.not.reduce(into: []) { all, file in
      let words = String(
        localized:
          "\(file) has no notes from Google Keep in it (the zip from takeout.google.com with Keep selected)."
      )
      if !all.contains(words) { all.append(words) }
    }
  }

  private func counts(_ found: FoundInKeep) -> [(name: String, count: Int)] {
    [
      (String(localized: "Notes"), found.notes),
      (String(localized: "Checklists"), found.checklists),
      (String(localized: "Archived, into a list of their own"), found.archived),
      (String(localized: "Labels, kept as tags"), found.labels),
      (String(localized: "Pictures"), found.pictures),
      (String(localized: "Recordings and other files"), found.files),
    ]
  }
}

/// A row that says how many, read as one.
private struct KeepCount: View {
  let name: String
  var names = ""
  let count: Int

  var body: some View {
    HStack(spacing: 12) {
      VStack(alignment: .leading, spacing: 2) {
        Text(verbatim: name).foregroundStyle(Tone.foreground)
        if !names.isEmpty {
          Text(verbatim: names).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
            .lineLimit(3)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      Text(count, format: .number).monospacedDigit().foregroundStyle(Tone.mutedForeground)
    }
    .accessibilityElement(children: .combine)
  }
}

extension FoundInKeep.Left {
  /// The first few by name, and that there are more.
  fileprivate var some: String {
    names.joined(separator: ", ") + (!names.isEmpty && count > names.count ? ", …" : "")
  }

  /// Nil for a reason this app doesn't know.
  fileprivate var words: String? {
    switch why {
    case "trashed": String(localized: "In Keep’s trash")
    case "empty": String(localized: "Notes with nothing in them")
    case "twice": String(localized: "The same note more than once")
    case "broken": String(localized: "Notes that can’t be read")
    case "tooLong": String(localized: "Too long for one note")
    case "filesOff": String(localized: "Pictures and files: only a server can keep them")
    case "fileMissing": String(localized: "Pictures and files missing from the export")
    case "fileTooBig": String(localized: "Pictures and files over the server’s limit")
    case "labels": String(localized: "Labels after the 20th on a note")
    case "colours": String(localized: "Colours of notes")
    case "formatting": String(localized: "Bold, headings and the like: the text comes in plain")
    case "people": String(localized: "Who a note was shared with: it comes in for you alone")
    case "reminders": String(localized: "Reminders: Google leaves out their time")
    default: nil
    }
  }
}

extension Importer.Ended {
  /// How bringing Keep's notes in ended, a sentence each: the notes, those here already, their pictures.
  var keepWords: String {
    var words = [String(localized: "Brought in: \(tasks) notes.")]
    if already > 0 {
      words.append(String(localized: "\(already) were here already, or are in the trash."))
    }
    if coming > 0 {
      words.append(String(localized: "\(coming) pictures and files follow in the background."))
    }
    if filesFailed > 0 {
      words.append(
        String(
          localized:
            "\(filesFailed) pictures and files didn’t come in: they can’t be read, or there’s no room for them. Import the file again to try once more."
        ))
    }
    return words.joined(separator: " ")
  }
}
