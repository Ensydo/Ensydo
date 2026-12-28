import EnsydoKit
import SwiftUI

nonisolated func arr(_ what: String) {
  let line = "ARR \(String(format: "%.3f", Date().timeIntervalSince1970)) \(what)\n"
  let to = "/tmp/ensydo-arr.log"
  if !FileManager.default.fileExists(atPath: to) { FileManager.default.createFile(atPath: to, contents: nil) }
  guard let file = FileHandle(forWritingAtPath: to) else { return }
  _ = try? file.seekToEnd()
  try? file.write(contentsOf: Data(line.utf8))
  try? file.close()
}
let probe = UserDefaults.standard.integer(forKey: "probe")

/// The areas with their lists, each dragged by its grip: a list among its area's or into another
/// area, an area among the user's own (Android's ArrangeSheet).
// @feature:lists.reorder @feature:views.phone-arrange
struct ArrangeSheet: View {
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  /// As dropped, until Browse shows it.
  @State private var arrange = Arrange([])
  /// Drops the core hasn't written yet.
  @State private var writing = 0
  @State private var asked: Asked?
  @State private var asking = false
  @State private var odd = false

  /// A drop that changes who sees the list.
  private struct Asked {
    let list: String
    let name: String
    let area: String?
    let into: String
    let place: Int
    let ask: MoveTarget.Ask
  }

  private var areas: [Browse.Area] { session.browse.shown.model?.areas ?? [] }

  private func say(_ what: String) {
    arr(what + " " + arrange.lines.map { String($0.id.suffix(3)) }.joined(separator: ","))
  }

  var body: some View {
    let _ = arr("body")
    NavigationStack {
      List {
        ForEach(arrange.lines) { line in
          row(line).moveDisabled(!line.movable).pageRow()
        }
        .onMove { from, to in
          say("onMove \(Array(from)) \(to)")
          if let from = from.first { drop(from: from, to: to) }
        }
      }
      .page()
      .environment(\.editMode, .constant(.active))
      .navigationTitle("Arrange lists")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
      }
    }
    .presentationDetents([.large])
    .presentationDragIndicator(.visible)
    .onChange(of: areas, initial: true) {
      say("areas writing \(writing)")
      if writing == 0 { arrange = Arrange(areas) }
    }
    .task {
      while probe > 0, !Task.isCancelled {
        try? await Task.sleep(for: .milliseconds(300))
        if probe == 1 { session.browse.nudge() }
        if probe == 2 { arrange = Arrange(areas) }
        if probe == 3 { odd.toggle() }
      }
    }
    .alert(
      asked?.ask.kind == "unshare"
        ? "Stop sharing “\(asked?.name ?? "")”?" : "Share “\(asked?.name ?? "")”?",
      isPresented: $asking, presenting: asked
    ) { to in
      if to.ask.kind == "unshare" {
        Button("Keep sharing") { move(to) }
        Button("Stop sharing", role: .destructive) { move(to, stop: true) }
      } else {
        Button("Share") { move(to) }
      }
      // Back to where it was.
      Button("Cancel", role: .cancel) { withAnimation(.snappy) { arrange = Arrange(areas) } }
    } message: { to in
      if to.ask.kind == "unshare" {
        Text(
          "It’s shared because it’s in \(Words.name(to.ask.area ?? "")). If you move it out, you can keep sharing it with the same people or keep it just for you."
        )
      } else {
        Text("Everyone in \(to.into) will see “\(to.name)” and its tasks.")
      }
    }
  }

  private func drop(from: Int, to: Int) {
    guard arrange.lines.indices.contains(from) else { return }
    let line = arrange.lines[from]
    guard let drop = arrange.move(from: from, to: to) else { return }
    switch drop {
    case .area(let id, let place):
      session.moveArea(id, to: place)
      settle()
    case .list(let id, let area, let place, let ask):
      guard let ask, case .list(let list) = line else {
        session.moveList(id, into: area, at: place)
        return settle()
      }
      asked = Asked(
        list: id, name: Words.name(list.name), area: area,
        into: Words.name(areas.first { $0.id == area }?.name ?? ""), place: place, ask: ask)
      asking = true
    }
  }

  private func move(_ to: Asked, stop: Bool = false) {
    session.moveList(to.list, into: to.area, at: to.place, stop: stop)
    settle()
  }

  /// The lists as they are, once the core has the drop: one it didn't take goes back.
  private func settle() {
    writing += 1
    Task {
      await session.browse.written()
      say("written \(Arrange(areas).lines.map { String($0.id.suffix(3)) }.joined(separator: ","))")
      writing -= 1
      if writing == 0, !asking { arrange = Arrange(areas) }
    }
  }

  @ViewBuilder private func row(_ line: Arrange.Line) -> some View {
    switch line {
    case .area(let area, _):
      HStack(spacing: 12) {
        if area.legacy, let place = area.place {
          ListIconView(icon: place.icon, color: Tone.list(place.color), size: 18)
        } else {
          AreaMark(icon: area.icon, color: area.color)
        }
        Text(
          area.name.map(Words.name)
            ?? String(localized: area.shared ? "Shared with you" : "Personal")
        )
        .type(Typography.rowSemibold).foregroundStyle(Tone.foreground).lineLimit(1)
        Spacer(minLength: 0)
      }
      .padding(.leading, 20)
      .frame(minHeight: 48)
      .accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isHeader)
    case .list(let list):
      HStack(spacing: 12) {
        ListIconView(icon: list.icon, color: Tone.list(list.color), size: 20).opacity(odd ? 1 : 0.99)
        Text(Words.name(list.name)).type(Typography.row).foregroundStyle(Tone.foreground)
          .lineLimit(1)
        Spacer(minLength: 0)
      }
      .padding(.leading, 40)
      .frame(minHeight: 44)
      .accessibilityElement(children: .combine)
    }
  }
}
