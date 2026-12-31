import EnsydoKit
import SwiftUI

/// Tasks from every list that have something in common: assigned to the user, with a tag, a saved
/// filter's, for anytime or put off. Or every note.
struct GatheredView: View {
  private let what: Gathering
  /// The filter as Browse has it, until its page is there.
  private let filter: Browse.Filter?
  @State private var model: Listing<Gathered>
  @State private var picking = Picking()
  @State private var finding = false
  /// Where the plus was let go.
  @State private var spot: AddedFrom?
  @State private var filtering: FilterBy?
  @State private var editing = false
  /// Deleted here: back to where it was opened.
  @State private var leaving = false
  @Environment(Session.self) private var session

  init(_ what: Gathering, filter: Browse.Filter? = nil, hub: ScreenHub) {
    self.what = what
    self.filter = filter
    _model = State(initialValue: Listing(what, hub, kept: Launch.looks))
  }

  /// The saved filter's id.
  private var saved: String? { if case .filter(let id) = what { id } else { nil } }
  /// It as it is now: edited, it has another icon than when the page was opened.
  private var icon: ListIcon? {
    (session.browse.shown.model?.filters.first { $0.id == saved } ?? filter)?.icon
  }

  private var name: String {
    switch what {
    case .assigned: return String(localized: "Assigned to me")
    case .anytime: return String(localized: "Anytime")
    case .someday: return String(localized: "Someday")
    case .notes: return String(localized: "Notes")
    case .tag(let tag): return tag
    case .filter:
      let name = model.shown.model?.name ?? filter?.name ?? ""
      return name.isEmpty ? String(localized: "Untitled") : name
    }
  }

  private var about: String? {
    switch what {
    case .assigned: String(localized: "Everything assigned to you, from all your lists")
    case .anytime: String(localized: "Everything you can do whenever it suits you")
    case .someday: String(localized: "Ideas and plans for later")
    case .notes: String(localized: "All your notes in one place")
    case .tag: nil
    case .filter: model.shown.model?.description
    }
  }

  private var nothing: LocalizedStringResource {
    switch what {
    case _ where model.narrowed: "No tasks match this filter."
    case .notes: "Notes from all your lists show here."
    case .assigned: "Nothing assigned to you."
    case .anytime, .someday: "No open tasks."
    case .tag: "No open tasks with this tag."
    case .filter: "No tasks match this filter."
    }
  }

  private var from: AddedFrom {
    switch what {
    case .tag(let tag): .tag(tag)
    case .anytime: .anytime
    case .someday: .someday
    case .notes: .notes
    case .assigned, .filter: .other
    }
  }

  var body: some View {
    // One header for both, as on a list's page.
    ZStack {
      if model.isBoard, model.shown.model != nil {
        SmartBoardView(page: model, nothing: nothing, from: from, spot: $spot)
      } else {
        rows
      }
    }
    .header(
      name, about: about,
      heading: !model.isBoard
        && model.shown.model?.groups.first.map { GroupHeading.shows($0.key) } ?? false,
      fixed: model.isBoard,
      tools: model.shown.model.map { page in
        PageMenu(
          page: model, finding: $finding, selects: page.groups.contains { !$0.rows.isEmpty },
          edit: saved.map { _ in { editing = true } },
          delete: saved.map { id in
            {
              session.trashFilter(id)
              leaving = true
            }
          })
      },
      below: PageFilter.below(
        model.shown.model?.filters, $model.filter, open: $filtering, finding: $finding)
    ) { mark }
    .addButton(
      // What a new task gets may not show it on the others.
      from: from, notes: what == .notes, spot: from == .other ? nil : $spot,
      below: { from == .other ? nil : model.shown.model?.adding(below: $0, of: from) }
    ) { model.filter.keep($0) }
    .jumps(model.isBoard ? nil : model.shown.model.map(headings), finding: finding)
    .selecting(picking)
    // Nothing is done to tasks that aren't shown any more.
    .onChange(of: model.filter) { picking.end() }
    .sheet(item: $filtering) {
      FilterSheet(by: $0, offers: model.shown.model?.filters, filter: $model.filter).escapes()
    }
    .modifier(Leaving(now: leaving))
    .sheet(isPresented: $editing) {
      FilterForm(session: session, id: saved, details: model.shown.model?.description ?? "").says()
        .tint(Tone.primaryText)
    }
    .task(id: model.look) { await model.run() }
    .task(id: model.shown.model?.nextChangeAt) {
      // A note turns a week old while the page is open.
      guard let at = model.shown.model?.nextChangeAt else { return }
      try? await Task.sleep(for: .seconds(max(1, Double(at) / 1000 - Date.now.timeIntervalSince1970)))
      if !Task.isCancelled { session.tick() }
    }
  }

  private var rows: some View {
    List {
      if case .missing = model.shown {
        EmptyPage(title: "This filter is gone", text: "It was deleted, here or on another device.")
      } else if let page = model.shown.model {
        PageEdge(Jump.top)
        let done = page.options.doneMode == "section" ? page.done : []
        if page.groups.allSatisfy(\.rows.isEmpty), done.isEmpty { EmptyPage(title: nothing) }
        ForEach(page.groups) { part in
          GroupHeading(part.key, list: part.listName, mark: part.rows.first?.listMark)
            .id(part.key.place)
          rows(part.rows, page, in: part.key.kind == "earlier" ? nil : .init(part.key))
        }
        if !done.isEmpty {
          Heading(String(localized: "Completed")).id("done")
          rows(done, page, in: nil, showList: true)
        }
        PageEdge(Jump.bottom)
      } else {
        PageLoading()
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
  }

  /// The page's headings, from top to bottom.
  private func headings(_ page: Gathered) -> [Jump] {
    var all: [Jump] = page.groups.compactMap { part -> Jump? in
      GroupHeading.title(part.key, list: part.listName).map { Jump(part.key.place, $0, part.rows) }
    }
    if page.options.doneMode == "section", !page.done.isEmpty {
      all.append(Jump("done", String(localized: "Completed"), page.done))
    }
    return all
  }

  @ViewBuilder private var mark: some View {
    switch what {
    case .assigned: Glyph(.assigned, 30).foregroundStyle(Tone.view("assigned"))
    case .anytime: Glyph(.area, 30).foregroundStyle(Tone.view("anytime"))
    case .someday: Glyph(.someday, 30).foregroundStyle(Tone.view("someday"))
    case .notes: Glyph(.description, 30).foregroundStyle(Tone.view("notes"))
    case .tag:
      Glyph(.tag, 30).foregroundStyle(
        model.shown.model?.tagColor.map { Tints.color($0.color) } ?? Tone.mutedForeground)
    case .filter:
      if let icon {
        ListIconView(icon: icon, color: Tone.mutedForeground, size: 30)
      } else {
        Glyph(.filter, 30).foregroundStyle(Tone.mutedForeground)
      }
    }
  }

  private func rows(
    _ tasks: [TaskRow], _ page: Gathered, in group: AddGroup?, showList: Bool = false
  ) -> some View {
    ForEach(tasks) {
      TaskRowView(
        task: $0, showList: showList || page.options.group != "list",
        description: $0.preview?.joined(separator: "\n"), lines: page.options.lines)
    }
    .takesPlus(tasks, in: group, of: from, at: $spot)
  }
}
