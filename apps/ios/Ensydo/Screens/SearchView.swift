import EnsydoKit
import SwiftUI

/// Search, a tab of its own as iOS has it: what was opened last, then what's found while typing.
/// The core finds and orders; a filter picked is a token in the field.
struct SearchView: View {
  @Environment(OpenCard.self) private var card
  @State private var finder: Finder
  @State private var words = Launch.search ?? ""
  @State private var filters: [SearchResults.Filter] = []
  @State private var path: [Place] = []
  @State private var typing = false

  init(hub: ScreenHub) {
    self.hub = hub
    _finder = State(initialValue: Finder(hub))
  }
  private let hub: ScreenHub

  private var query: String { SearchResults.query(filters, words) }
  private var blank: Bool { query.allSatisfy(\.isWhitespace) }

  /// What the core is asked: another text, or another task opened meanwhile.
  private struct Asked: Hashable {
    let query: String
    let opened: [String]
  }

  var body: some View {
    NavigationStack(path: $path) {
      List {
        if !blank { kinds }
        if let found = finder.found { results(found) }
      }
      .page()
      .scrollDismissesKeyboard(.immediately)
      .navigationTitle("Search")
      .navigationBarTitleDisplayMode(.inline)
      .navigationDestination(for: Place.self) {
        PlacePage(place: $0, hub: hub, path: $path)
          // As everywhere, not as in the search field.
          .autocorrectionDisabled(false).textInputAutocapitalization(.sentences)
      }
    }
    .searchable(text: $words, tokens: $filters, isPresented: $typing, prompt: Text("Search")) {
      Text(Self.name($0))
    }
    .autocorrectionDisabled()
    .textInputAutocapitalization(.never)
    .task(id: Asked(query: query, opened: blank ? card.opened : [])) {
      await finder.run(query, opened: card.opened)
    }
  }

  @ViewBuilder private func results(_ found: SearchResults) -> some View {
    ForEach(found.options) { option in
      row { mark(option) } text: {
        Text(Self.name(option)).type(Typography.row).foregroundStyle(Tone.foreground)
      } action: {
        pick(option)
      }
    }
    if !found.picking {
      if found.recent {
        tasks(found, "Recent tasks")
        tags(found)
      } else {
        tags(found)
        lists(found)
        tasks(found, "Tasks")
      }
      if !found.recent, found.tasks.isEmpty, found.lists.isEmpty, found.tags.isEmpty,
        found.options.isEmpty
      {
        nothing
      }
    } else if found.options.isEmpty {
      nothing
    }
  }

  private var nothing: some View {
    Text("No tasks found.").type(Typography.body).foregroundStyle(Tone.mutedForeground)
      .frame(maxWidth: .infinity).padding(.vertical, 28).pageRow()
  }

  @ViewBuilder private func tasks(_ found: SearchResults, _ title: LocalizedStringKey) -> some View {
    if !found.tasks.isEmpty {
      heading(title)
      ForEach(found.tasks) { hit in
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
                  ? AttributedString(localized: "Untitled") : Self.marked(hit.row.title, hit.title)
              )
              .type(Typography.row)
              .foregroundStyle(hit.row.done ? Tone.mutedForeground : Tone.foreground)
              Spacer(minLength: 0)
              Text(hit.row.listName).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
                .layoutPriority(-1)
            }
            if let context = hit.context { ContextLine(context: context, more: hit.more) }
          }
          .lineLimit(1)
        } action: {
          card.open(hit.row)
        }
        .accessibilityIdentifier("found \(hit.row.title)")
      }
    }
  }

  @ViewBuilder private func lists(_ found: SearchResults) -> some View {
    if !found.lists.isEmpty {
      heading("Lists")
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
          path.append(.list(.init(list)))
        }
      }
    }
  }

  /// Tags, each to its page.
  @ViewBuilder private func tags(_ found: SearchResults) -> some View {
    if !found.tags.isEmpty {
      heading("Tags")
      Flow(spacing: 8) {
        ForEach(found.tags, id: \.self) { tag in
          chip { path.append(.tag(tag)) } label: {
            Text(tag).foregroundStyle(Tone.foreground)
          }
          .accessibilityIdentifier("tag \(tag)")
        }
      }
      .padding(.horizontal, 22)
      .padding(.vertical, 6)
      .pageRow()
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

  private func heading(_ title: LocalizedStringKey) -> some View {
    Text(title).type(Typography.label).foregroundStyle(Tone.mutedForeground)
      .frame(maxWidth: .infinity, alignment: .leading)
      .padding(.horizontal, 22).padding(.top, 14).padding(.bottom, 4)
      .accessibilityAddTraits(.isHeader)
      .pageRow()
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
      .frame(minHeight: 44)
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
