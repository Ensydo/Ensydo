import EnsydoKit
import SwiftUI

/// Search: what was opened last, then what's found while typing. Cancel goes back.
/// The core finds and orders; a filter picked is a token in the field.
struct SearchView: View {
  @Environment(OpenCard.self) private var card
  @State private var finder: Finder
  @State private var words = Launch.search ?? ""
  @State private var filters: [SearchResults.Filter] = []
  @State private var typing = false
  /// With nothing typed: all there is, not only the first few.
  @State private var more = false
  @Environment(Ways.self) private var ways
  @Environment(Session.self) private var session

  /// So many tasks and places at first, and tags on their line before "Show more" is offered.
  private static let few = 3
  private static let tagsOnLine = 6

  init(hub: ScreenHub) { _finder = State(initialValue: Finder(hub)) }

  private var query: String { SearchResults.query(filters, words) }
  private var blank: Bool { query.allSatisfy(\.isWhitespace) }
  /// After a `>`: no tasks, only commands.
  private var commandsOnly: Bool { filters.isEmpty && SearchCommands.only(words) }

  /// What the core is asked: another text, or another task opened meanwhile.
  private struct Asked: Hashable {
    let query: String
    let opened: [String]
  }

  var body: some View {
    List {
      if commandsOnly {
        let commands = self.commands
        if commands.isEmpty { nothing } else { list(commands) }
      } else {
        if !blank { kinds }
        if let found = finder.found { results(found) }
      }
    }
    .modifier(EndsWithField(blank: blank))
    .page()
    .scrollDismissesKeyboard(.immediately)
    .navigationTitle("Search")
    .navigationBarTitleDisplayMode(.inline)
    .searchable(
      text: $words, tokens: $filters, isPresented: $typing,
      placement: .navigationBarDrawer(displayMode: .always), prompt: Text("Search")
    ) {
      Text(Self.name($0))
    }
    .onSubmit(of: .search) { remember() }
    .onAppear { if blank { typing = true } }
    .autocorrectionDisabled()
    .textInputAutocapitalization(.never)
    .task(id: Asked(query: query, opened: blank ? session.recents.tasks : [])) {
      await finder.run(query, opened: session.recents.tasks)
    }
    .task { await finder.readCommands() }
  }

  @ViewBuilder private func results(_ found: SearchResults) -> some View {
    // While a filter is typed, only what can follow it.
    let commands = found.picking || found.recent ? [] : self.commands
    ForEach(found.options) { option in
      row { mark(option) } text: {
        Text(Self.name(option)).type(Typography.row).foregroundStyle(Tone.foreground)
      } action: {
        pick(option)
      }
    }
    if !found.picking {
      if found.recent {
        recent(found)
      } else {
        tags(found)
        lists(found)
        tasks(found.tasks)
        events(found.events)
      }
      if !found.recent, found.tasks.isEmpty, found.lists.isEmpty, found.tags.isEmpty,
        found.events.isEmpty, found.options.isEmpty, commands.isEmpty
      {
        nothing
      }
      list(commands)
    } else if found.options.isEmpty {
      nothing
    }
  }

  /// The commands what's typed asks for; none while filtering.
  // @feature:views.command-palette
  private var commands: [SearchCommands.Command] {
    filters.isEmpty ? finder.commands.found(words) { Self.about($0)?.name } : []
  }

  @ViewBuilder private func list(_ commands: [SearchCommands.Command]) -> some View {
    if !commands.isEmpty { heading("Commands") }
    ForEach(commands, id: \.self) { command in
      if let about = Self.about(command) {
        row { Glyph(about.icon, 18).foregroundStyle(Tone.mutedForeground) } text: {
          Text(about.name).type(Typography.row).foregroundStyle(Tone.foreground).lineLimit(1)
        } action: {
          run(command)
        }
        .accessibilityIdentifier("command \(about.name)")
      }
    }
  }

  private typealias About = (name: String, icon: Icon)

  /// Nil: a place this app has no page for.
  private static func about(_ command: SearchCommands.Command) -> About? {
    func to(_ place: String, _ icon: Icon) -> About {
      (String(localized: "Go to \(place)"), icon)
    }
    switch command {
    case .newTask: return (String(localized: "New task"), .add)
    case .settings: return (String(localized: "Open Settings"), .settings)
    case .go("today"): return to(String(localized: "Today"), .calendarCheck)
    case .go("upcoming"): return to(String(localized: "Upcoming"), .calendarRange)
    case .go("anytime"): return to(String(localized: "Anytime"), .area)
    case .go("someday"): return to(String(localized: "Someday"), .someday)
    case .go("habits"): return to(String(localized: "Routines"), .routines)
    case .go("calendar"): return to(String(localized: "Calendar"), .calendar)
    case .go("updates"): return to(String(localized: "Updates"), .forYou)
    case .go("reminders"): return to(String(localized: "Reminders"), .bell)
    case .go("activity"): return to(String(localized: "Activity"), .activity)
    case .go("completed"): return to(String(localized: "Completed"), .completed)
    case .go: return nil
    }
  }

  /// The search is over with it.
  private func run(_ command: SearchCommands.Command) {
    let inbox = session.browse.shown.model?.inbox?.id
    if command == .newTask, inbox == nil { return }
    words = ""
    typing = false
    ways.leave(.search)
    switch command {
    case .newTask: ways.start = inbox.map { .task(.list($0)) }
    case .settings: ways.start = .settings(.all)
    case .go(let place): LastView(place).map(ways.go)
    }
  }

  private var nothing: some View {
    Text("No tasks found.").type(Typography.body).foregroundStyle(Tone.mutedForeground)
      .frame(maxWidth: .infinity).padding(.vertical, 28).pageRow()
  }

  /// The tasks and places opened last and the tags on one line, each under its heading; "Show
  /// more" has the rest.
  // @feature:views.jump-to-recent
  // @feature:search.recent
  @ViewBuilder private func recent(_ found: SearchResults) -> some View {
    let few = more ? Int.max : Self.few
    let searches = session.recents.searches
    let places = session.recents.places.compactMap(place)
    if !found.tasks.isEmpty { heading("Recent tasks") }
    tasks(Array(found.tasks.prefix(few)), last: session.recents.tasks.first)
    if !places.isEmpty { heading("Recent lists") }
    ForEach(places.prefix(few), id: \.id) { place in
      row { place.mark } text: {
        Text(place.name).type(Typography.row).foregroundStyle(Tone.foreground).lineLimit(1)
      } action: {
        go(place.id)
      }
      .accessibilityIdentifier("recent \(place.name)")
    }
    if more, !searches.isEmpty {
      heading("Recent searches")
      ForEach(searches, id: \.self) { again($0) }
    }
    if !found.tags.isEmpty { heading("Tags") }
    if more {
      tags(found)
    } else if !found.tags.isEmpty {
      ScrollView(.horizontal) {
        HStack(spacing: 6) { tagChips(found) }.padding(.horizontal, 22).padding(.vertical, 10)
      }
      .scrollIndicators(.hidden)
      .pageRow()
    }
    if !more,
      found.tasks.count > few || places.count > few || !searches.isEmpty
        || found.tags.count > Self.tagsOnLine
    {
      row { Glyph(.chevronDown, 18).foregroundStyle(Tone.mutedForeground) } text: {
        Text("Show more").type(Typography.row).foregroundStyle(Tone.mutedForeground)
      } action: {
        more = true
      }
      .accessibilityIdentifier("show more")
    }
  }

  /// A search from before, typed again by a tap.
  private func again(_ search: Recents.Search) -> some View {
    let filters = search.filters.map { ($0.kind == .tag ? "#" : "") + Self.name($0) }
    let name = (filters + [search.words]).filter { !$0.isEmpty }.joined(separator: " ")
    return row { Glyph(.history, 18).foregroundStyle(Tone.mutedForeground) } text: {
      Text(name).type(Typography.row).foregroundStyle(Tone.foreground).lineLimit(1)
    } action: {
      self.filters = search.filters
      words = search.words
    }
    .accessibilityIdentifier("search again \(name)")
  }

  /// Something found was opened: the search is worth offering again.
  private func remember() {
    if !commandsOnly { session.recents.searched(.init(filters, words)) }
  }

  /// What the rows under it are, said quietly.
  private func heading(_ name: LocalizedStringResource) -> some View {
    Text(name).type(Typography.label).foregroundStyle(Tone.mutedForeground).lineLimit(1)
      .accessibilityAddTraits(.isHeader)
      .padding(.top, 12)
      .padding(.bottom, 4)
      .padding(.horizontal, 22)
      .frame(maxWidth: .infinity, alignment: .leading)
      .pageRow()
  }

  private struct Recent {
    let id: LastView
    let name: String
    let mark: AnyView
  }

  /// As it is now; none: it's gone or put away.
  private func place(_ seen: LastView) -> Recent? {
    func quiet(_ name: String, _ icon: Icon) -> Recent {
      Recent(
        id: seen, name: name,
        mark: AnyView(Glyph(icon, 18).foregroundStyle(Tone.mutedForeground)))
    }
    let browse = session.browse.shown.model
    switch seen {
    case .inbox:
      return browse?.inbox.map {
        Recent(
          id: seen, name: $0.name,
          mark: AnyView(ListIconView(icon: $0.icon, color: Tone.inbox, size: 18)))
      }
    case .page(.today): return quiet(String(localized: "Today"), .calendarCheck)
    case .page(.upcoming): return quiet(String(localized: "Upcoming"), .calendarRange)
    case .page(.routines): return quiet(String(localized: "Routines"), .routines)
    case .page(.assigned): return quiet(String(localized: "Assigned to me"), .assigned)
    case .page: return nil
    case .list(let id):
      return browse?.place(id).map {
        Recent(
          id: seen, name: $0.name.isEmpty ? String(localized: "Untitled") : $0.name,
          mark: AnyView(
            ListIconView(icon: $0.icon, color: Tone.list($0.color, inbox: false), size: 18)))
      }
    case .filter(let id):
      return browse?.filters.first { $0.id == id }.map {
        Recent(
          id: seen, name: $0.name,
          mark: AnyView(ListIconView(icon: $0.icon, color: Tone.mutedForeground, size: 18)))
      }
    }
  }

  private func go(_ seen: LastView) {
    let browse = session.browse.shown.model
    switch seen {
    case .page(.assigned): ways.open(.assigned)
    case .inbox, .page:
      // Browse isn't left on a search that's over.
      ways.leave(.search)
      ways.go(seen)
    case .list(let id): browse?.place(id).map { ways.open(.list($0)) }
    case .filter(let id): browse?.filters.first { $0.id == id }.map { ways.open(.filter($0)) }
    }
  }

  /// `last`: the one opened last, which says so in place of its list.
  @ViewBuilder private func tasks(
    _ hits: [SearchResults.TaskHit], last: String? = nil
  ) -> some View {
    if !hits.isEmpty {
      ForEach(hits) { hit in
        row {
          if hit.row.isNote {
            Glyph(.notes, 18).foregroundStyle(Tone.mutedForeground)
          } else {
            TaskBox(done: hit.row.done, priority: hit.row.priority)
          }
        } text: {
          VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 12) {
              Text(
                hit.row.title.isEmpty
                  ? AttributedString(localized: "Untitled") : Words.title(hit.row, marking: hit.title)
              )
              .type(Typography.row)
              .foregroundStyle(hit.row.done ? Tone.mutedForeground : Tone.foreground)
              Spacer(minLength: 0)
              Text(hit.id == last ? String(localized: "Last open") : hit.row.listName).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
                .layoutPriority(-1)
            }
            if let context = hit.context { ContextLine(context: context, more: hit.more) }
          }
          .lineLimit(1)
        } action: {
          remember()
          card.open(hit.row)
        }
        .accessibilityIdentifier("found \(hit.row.title)")
      }
    }
  }

  @ViewBuilder private func lists(_ found: SearchResults) -> some View {
    if !found.lists.isEmpty {
      ForEach(found.lists) { list in
        row {
          ListIconView(icon: list.icon, color: Tone.list(list.color, inbox: list.inbox), size: 18)
        } text: {
          VStack(alignment: .leading, spacing: 0) {
            Text(list.name.isEmpty ? String(localized: "Untitled") : list.name)
              .type(Typography.row).foregroundStyle(Tone.foreground)
            if let section = list.section {
              Text("Section \(section)").type(Typography.xs).foregroundStyle(Tone.mutedForeground)
            }
          }
          .lineLimit(1)
        } action: {
          remember()
          ways.open(.list(.init(list)))
        }
      }
    }
  }

  // @feature:search.events
  private func events(_ hits: [SearchResults.EventHit]) -> some View {
    ForEach(hits) { event in
      row {
        Circle().fill(Tints.color(event.color)).frame(width: 8, height: 8)
      } text: {
        Text(event.title.isEmpty ? String(localized: "Untitled") : event.title)
          .type(Typography.row).foregroundStyle(Tone.foreground).lineLimit(1)
        Spacer(minLength: 0)
        Text(Words.time(event)).type(Typography.xs).monospacedDigit()
          .foregroundStyle(Tone.mutedForeground).lineLimit(1).layoutPriority(1)
      } action: {
        remember()
        card.event = .init(id: event.key)
      }
      .accessibilityIdentifier("found \(event.title)")
    }
  }

  /// Tags, each to its page.
  @ViewBuilder private func tags(_ found: SearchResults) -> some View {
    if !found.tags.isEmpty {
      Flow(spacing: 6) {
        tagChips(found)
      }
      .padding(.horizontal, 22)
      .padding(.vertical, 10)
      .pageRow()
    }
  }

  private func tagChips(_ found: SearchResults) -> some View {
    ForEach(found.tags, id: \.self) { tag in
      chip {
        remember()
        ways.open(.tag(tag))
      } label: {
        TagLabel(tag: tag, color: found.tagColors?[tag])
      }
      .accessibilityIdentifier("tag \(tag)")
    }
  }

  /// The kinds of filter to add: a tap begins one in the field.
  private var kinds: some View {
    ScrollView(.horizontal) {
      HStack(spacing: 8) {
        ForEach(SearchResults.FilterKind.allCases, id: \.self) { kind in
          chip {
            words = words.isEmpty || words.hasSuffix(" ") ? words + kind.prefix : words + " " + kind.prefix
            typing = true
          } label: {
            Glyph(Self.icon(kind), 16).foregroundStyle(Tone.mutedForeground)
            Text(Self.name(kind)).foregroundStyle(Tone.foreground)
            Text(kind.prefix).foregroundStyle(Tone.mutedForeground).accessibilityHidden(true)
          }
        }
      }
      .padding(.horizontal, 22)
      .padding(.vertical, 6)
    }
    .scrollIndicators(.hidden)
    .pageRow()
  }

  private func pick(_ option: SearchResults.Filter) {
    if !filters.contains(where: { $0.token == option.token }) { filters.append(option) }
    words = SearchResults.withoutTyped(words)
  }

  private func row(
    @ViewBuilder mark: () -> some View, @ViewBuilder text: () -> some View,
    action: @escaping () -> Void
  ) -> some View {
    let mark = mark()
    let text = text()
    return Button(action: action) {
      HStack(spacing: 12) {
        mark.frame(minWidth: 20)
        text
        Spacer(minLength: 0)
      }
      .padding(.vertical, 6)
      .frame(minHeight: 48)
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .padding(.horizontal, 22)
    .pageRow()
  }

  private func chip(
    action: @escaping () -> Void, @ViewBuilder label: () -> some View
  ) -> some View {
    let label = label()
    return Button(action: action) {
      HStack(spacing: 6) { label }
        .type(Typography.body)
        .lineLimit(1)
        .padding(.horizontal, 12)
        .frame(minHeight: 32)
        .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.row, style: .continuous))
        // As tall to a finger as a button should be.
        .padding(.vertical, 6).contentShape(.rect).padding(.vertical, -6)
    }
    .buttonStyle(.plain)
  }

  @ViewBuilder private func mark(_ option: SearchResults.Filter) -> some View {
    if let mark = option.mark {
      ListIconView(icon: mark.icon, color: Tone.list(mark.color, inbox: mark.inbox), size: 18)
    } else if option.kind == .tag {
      Circle().fill(Tints.color(finder.found?.tagColors?[option.name])).frame(width: 10, height: 10)
    } else {
      Glyph(Self.icon(option.kind), 18).foregroundStyle(Tone.mutedForeground)
    }
  }

  private static func icon(_ kind: SearchResults.FilterKind) -> Icon {
    switch kind {
    case .tag: .tag
    case .list: .checklist
    case .person: .person
    case .status: .completed
    }
  }

  private static func name(_ kind: SearchResults.FilterKind) -> String {
    switch kind {
    case .tag: String(localized: "Tag")
    case .list: String(localized: "List")
    case .person: String(localized: "Person")
    case .status: String(localized: "Status")
    }
  }

  /// What a filter is called: the tag, list or person, or the status in the user's language.
  private static func name(_ filter: SearchResults.Filter) -> String {
    switch filter.kind {
    case .person where filter.you: String(localized: "You")
    case .status:
      filter.token == "is:done" ? String(localized: "Done") : String(localized: "Open")
    case .list where filter.name.isEmpty: String(localized: "Untitled")
    default: filter.name
    }
  }

  /// A text with the words found marked.
  fileprivate static func marked(_ text: String, _ spans: [SearchResults.Span]) -> AttributedString {
    var out = AttributedString(text)
    for span in spans {
      guard span.start < span.end,
        let range = Range(NSRange(location: span.start, length: span.end - span.start), in: text),
        let there = Range(range, in: out)
      else { continue }
      out[there].backgroundColor = Tone.highlight
      out[there].foregroundColor = Tone.foreground
    }
    return out
  }

  /// The line under a found task: where else the words are.
  private struct ContextLine: View {
    let context: SearchResults.Context
    let more: Int

    var body: some View {
      HStack(spacing: 6) {
        if let (icon, words) = source {
          HStack(spacing: 4) {
            if let icon { Glyph(icon, 12) }
            if let words { Text(words) }
          }
          .fixedSize()
        }
        Text(SearchView.marked(context.text, context.ranges)).layoutPriority(1)
        if more > 0 { Text(verbatim: "+\(more)").fixedSize() }
      }
      .type(Typography.xs)
      .foregroundStyle(Tone.mutedForeground)
    }

    private var source: (Icon?, String?)? {
      let from = context.source
      switch from.kind {
      case .body: return (.description, String(localized: "Description"))
      case .checklist: return (from.done == true ? .completed : .checklist, String(localized: "Checklist"))
      case .tag: return (.tag, String(localized: "Tag"))
      // A name found is the text itself: said once.
      case .file: return (.attachment, from.name == context.text ? nil : from.name)
      case .comment:
        let name = from.name.flatMap { $0.isEmpty ? nil : $0 } ?? String(localized: "Someone")
        return (nil, "\(from.you == true ? String(localized: "You") : name) · \(ago(from.ago))")
      }
    }

    private func ago(_ ago: SearchResults.Ago?) -> String {
      guard let ago else { return String(localized: "just now") }
      let past =
        switch ago.unit {
        case .day: DateComponents(day: -ago.count)
        case .hour: DateComponents(hour: -ago.count)
        case .minute: DateComponents(minute: -ago.count)
        }
      return RelativeDateTimeFormatter().localizedString(from: past)
    }
  }
}

/// The field put away with nothing in it is the way back.
private struct EndsWithField: ViewModifier {
  let blank: Bool
  @State private var ended = false
  /// iOS' own word: what the page asked for is false for a moment as it opens.
  @Environment(\.isSearching) private var searching
  @Environment(\.dismiss) private var dismiss
  @Environment(Ways.self) private var ways

  func body(content: Content) -> some View {
    content
      .onChange(of: searching) { was, now in
        trial.notice("searching \(was) to \(now), blank \(blank), path \(ways.pages[ways.tab]?.count ?? 0)")
        ended = was && !now && blank }
      .task(id: ended) {
        // Not under a page opened from it.
        guard ended, ways.pages[ways.tab]?.last == .search else { return }
        ways.leave(.search)
        // Taken out while iOS still closed the field, it can stay up.
        try? await Task.sleep(for: .milliseconds(700))
        trial.notice("search ended, still up: \(!Task.isCancelled)")
        if !Task.isCancelled { dismiss() }
      }
  }
}
