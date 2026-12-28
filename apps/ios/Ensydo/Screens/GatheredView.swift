import EnsydoKit
import SwiftUI

/// Tasks from every list that have something in common: assigned to the user, with a tag, a saved
/// filter's, for anytime or put off.
struct GatheredView: View {
  private let what: Gathering
  /// The filter as Browse has it, until its page is there.
  private let filter: Browse.Filter?
  @State private var model: Listing<Gathered>
  @State private var picking = Picking()
  @State private var filtering = false

  init(_ what: Gathering, filter: Browse.Filter? = nil, hub: ScreenHub) {
    self.what = what
    self.filter = filter
    _model = State(initialValue: Listing(what, hub, kept: Launch.looks))
  }

  private var name: String {
    switch what {
    case .assigned: return String(localized: "Assigned to me")
    case .anytime: return String(localized: "Anytime")
    case .someday: return String(localized: "Someday")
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
    case .tag: nil
    case .filter: model.shown.model?.description
    }
  }

  private var nothing: LocalizedStringResource {
    switch what {
    case _ where model.shown.model?.filters.chosen != nil: "No tasks match this filter."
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
    case .assigned, .filter: .other
    }
  }

  var body: some View {
    List {
      if case .missing = model.shown {
        EmptyPage(title: "This filter is gone", text: "It was deleted, here or on another device.")
      } else if let page = model.shown.model {
        let done = page.options.doneMode == "section" ? page.done : []
        if page.groups.allSatisfy(\.rows.isEmpty), done.isEmpty { EmptyPage(title: nothing) }
        ForEach(page.groups) { part in
          GroupHeading(part.key, list: part.listName, mark: part.rows.first?.listMark)
          rows(part.rows, page)
        }
        if !done.isEmpty {
          Heading(String(localized: "Completed"))
          rows(done, page, showList: true)
        }
      }
    }
    .page()
    .animation(.snappy, value: model.shown.model)
    .header(
      name, about: about,
      heading: model.shown.model?.groups.first.map { GroupHeading.shows($0.key) } ?? false,
      tools: model.shown.model.map { _ in ViewButton(page: model) },
      below: TagFilter.below(model.shown.model?.filters, $model.filter, open: $filtering)
    ) { mark }
    .addButton(from: from) { model.filter.keep($0) }
    .selecting(picking)
    // Nothing is done to tasks that aren't shown any more.
    .onChange(of: model.filter) { picking.end() }
    .sheet(isPresented: $filtering) {
      TagFilterSheet(offers: model.shown.model?.filters, filter: $model.filter)
    }
    .task(id: model.look) { await model.run() }
  }

  @ViewBuilder private var mark: some View {
    switch what {
    case .assigned: Glyph(.assigned, 30).foregroundStyle(Tone.pin)
    case .anytime: Glyph(.area, 30).foregroundStyle(Tone.anytime)
    case .someday: Glyph(.someday, 30).foregroundStyle(Tone.someday)
    case .tag:
      Glyph(.tag, 30).foregroundStyle(
        model.shown.model?.tagColor.map { Tints.color($0.color) } ?? Tone.mutedForeground)
    case .filter:
      if let icon = filter?.icon {
        ListIconView(icon: icon, color: Tone.mutedForeground, size: 30)
      } else {
        Glyph(.filter, 30).foregroundStyle(Tone.mutedForeground)
      }
    }
  }

  private func rows(_ tasks: [TaskRow], _ page: Gathered, showList: Bool = false) -> some View {
    ForEach(tasks) {
      TaskRowView(
        task: $0, showList: showList || page.options.group != "list", lines: page.options.lines)
    }
  }
}
