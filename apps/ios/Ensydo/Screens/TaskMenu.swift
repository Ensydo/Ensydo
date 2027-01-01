import EnsydoKit
import SwiftUI

/// What a task held in a list can have done to it without opening it.
struct TaskMenu: View {
  let task: TaskRow
  @Environment(Session.self) private var session
  @Environment(OpenCard.self) private var card
  @Environment(Picking.self) private var picking: Picking?

  var body: some View {
    let _ = RedrawLog.drawn("a row's menu")
    let _ = Self.block()
    let ids = [task.id]
    if !task.isNote {
      Button { task.done ? session.reopen(ids) : session.complete(ids) } label: {
        label(task.done ? "Reopen" : "task.done", task.done ? .restore : .check)
      }
      Button { card.held = .init(id: task.id, does: .when) } label: { label("When", .calendar) }
      Menu {
        Priorities(on: task.priority) { session.prioritise(ids, $0) }
      } label: {
        label("Priority", .flag)
      }
    }
    let sections = session.browse.shown.model?.place(task.listId)?.sections ?? []
    if !sections.isEmpty {
      Menu {
        Sections(sections, on: task.sectionName) { session.move(ids, to: task.listId, section: $0) }
      } label: {
        label("Section", .section)
      }
    }
    Menu {
      ForEach(session.browse.shown.model?.places ?? []) { place in
        if place.id != task.listId {
          Button(place.name) { session.move(ids, to: place.id) }
        }
      }
    } label: {
      label("Move", .move)
    }
    Button { card.held = .init(id: task.id, does: .tags) } label: { label("Tags", .tag) }
    Button { session.pin(ids) } label: {
      label(task.pinned ? "Unpin" : "Pin", task.pinned ? .unpin : .pin)
    }
    Button { session.duplicate(ids) } label: { label("Duplicate", .copy) }
    if task.isNote {
      if card.notebook != task.listId {
        Button { session.convert(ids, toNote: false) } label: {
          label("Turn into a task", .task)
        }
      }
    } else if !task.done {
      Button { session.convert(ids, toNote: true) } label: { label("Turn into a note", .note) }
    }
    if let picking {
      Button {
        picking.start(task.id)
        session.tips.slow(.swipe)
      } label: { label("Select", .completed) }
    }
    Section {
      Button(role: .destructive) { session.trash(ids) } label: { label("Delete", .trash) }
    }
  }

  /// TRIAL ONLY: the main thread waits once, as if for a slow disk.
  private static var blocked = false
  private static func block() {
    let seconds = UserDefaults.standard.double(forKey: "blockmenu")
    guard !blocked, seconds > 0 else { return }
    blocked = true
    usleep(UInt32(seconds * 1_000_000))
  }

  private func label(_ name: LocalizedStringKey, _ icon: Icon) -> some View {
    Label { Text(name) } icon: { icon.image() }
  }
}

/// A list's sections to choose from, "No section" first.
private struct Sections: View {
  let sections: [TaskCard.Section]
  /// The one it's in, by its name, where the page says it.
  let on: String?
  let pick: (String?) -> Void

  init(_ sections: [TaskCard.Section], on: String?, pick: @escaping (String?) -> Void) {
    self.sections = sections
    self.on = on
    self.pick = pick
  }

  var body: some View {
    Button("No section") { pick(nil) }
    ForEach(sections) { section in
      Button { pick(section.id) } label: {
        let name = section.name.isEmpty ? String(localized: "Untitled") : section.name
        if section.name == on {
          if UserDefaults.standard.bool(forKey: "symbols") {
            Label(name, systemImage: "checkmark")
          } else {
            Label { Text(name) } icon: { Icon.check.image() }
          }
        } else {
          Text(name)
        }
      }
    }
  }
}

/// The sheet a held task's menu opens: its dates or its tags, without its card.
struct HeldTaskSheet: View {
  private let held: OpenCard.Held
  private let hub: ScreenHub
  @State private var model: ScreenModel<TaskCard>
  @Environment(Session.self) private var session

  init(_ held: OpenCard.Held, hub: ScreenHub) {
    self.held = held
    self.hub = hub
    _model = State(initialValue: ScreenModel(.task(held.id), hub))
  }

  var body: some View {
    switch held.does {
    case .tags: TagSheet(tasks: [held.id], hub: hub)
    case .when:
      Group {
        if let card = model.shown.model {
          WhenSheet(Dates(card)) { session.when(held.id, $0) }
        } else {
          // As tall as the sheet will be, for the moment until the core has read it.
          Color.clear.presentationDetents([.height(780)]).presentationBackground(Tone.ground)
        }
      }
      .task { await model.run() }
    }
  }
}
