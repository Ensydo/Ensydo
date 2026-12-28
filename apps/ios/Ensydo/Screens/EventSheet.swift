import EnsydoKit
import SwiftUI

/// An event of a calendar by link, read only: when, where, who and what it says, with the call to
/// join, and Make a task.
struct EventSheet: View {
  @State private var model: ScreenModel<CalendarEvent>
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @Environment(\.openURL) private var openURL
  @State private var guests = false

  init(key: String, hub: ScreenHub) {
    _model = State(initialValue: ScreenModel(.page(.calendarEvent(key)), hub))
  }

  private var gone: Bool { if case .missing = model.shown { true } else { false } }

  var body: some View {
    VStack(alignment: .leading, spacing: 20) {
      if let event = model.shown.model {
        head(event)
        if event.location != nil || event.locationUrl != nil || event.organizer != nil
          || !event.guests.isEmpty
        {
          VStack(alignment: .leading, spacing: 4) {
            if let place = event.location ?? event.locationUrl {
              line(.place, to: event.locationUrl) { Text(verbatim: place).lineLimit(4) }
                .accessibilityIdentifier("event place")
            }
            if event.organizer != nil || !event.guests.isEmpty { people(event) }
          }
        }
        if !event.description.isEmpty {
          Text(Self.words(event.description))
            .type(Typography.body).foregroundStyle(Tone.foreground).tint(Tone.primaryText)
            .textSelection(.enabled)
            .accessibilityIdentifier("event description")
        }
        if !event.attachments.isEmpty {
          VStack(alignment: .leading, spacing: 4) {
            ForEach(event.attachments, id: \.self) { file in
              line(.attachment, to: file.url) { Text(verbatim: file.name).lineLimit(2) }
            }
          }
        }
        does(event)
      } else {
        Color.clear.frame(height: 160)
      }
    }
    .padding(.horizontal, 20)
    .padding(.top, 28)
    .padding(.bottom, 16)
    .fitted()
    .task { await model.run() }
    .onChange(of: gone) { if gone { dismiss() } }
  }

  private func head(_ event: CalendarEvent) -> some View {
    VStack(alignment: .leading, spacing: 4) {
      HStack(alignment: .top, spacing: 10) {
        RoundedRectangle(cornerRadius: 3, style: .continuous)
          .fill(Tints.color(event.color ?? "blue")).frame(width: 12, height: 12)
          .onFirstLine(of: Typography.sheetTitle)
        Text(event.title.isEmpty ? String(localized: "Untitled") : event.title)
          .type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
          .accessibilityAddTraits(.isHeader)
      }
      Text(
        verbatim:
          "\(Words.routineDay(event.date, days: event.days, thisYear: event.thisYear)) · \(Words.time(event.time))"
      )
      .type(Typography.body).foregroundStyle(Tone.foreground)
      Text(facts(event)).type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        .accessibilityIdentifier("event facts")
    }
  }

  private func facts(_ event: CalendarEvent) -> String {
    var all = [event.calendar, String(localized: "Read-only")]
    if event.tentative { all.append(String(localized: "Tentative")) }
    if let answer = event.answer { all.append(String(localized: "You: \(Self.answer(answer))")) }
    return all.joined(separator: " · ")
  }

  /// The whole line opens what it links to.
  private func line(_ icon: Icon, to: String? = nil, @ViewBuilder words: () -> some View)
    -> some View
  {
    let url = Self.url(to)
    return HStack(alignment: .top, spacing: 12) {
      Glyph(icon, 16).foregroundStyle(Tone.mutedForeground).onFirstLine(of: Typography.body)
      words().type(Typography.body)
        .foregroundStyle(url == nil ? Tone.foreground : Tone.primaryText)
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
    .padding(.vertical, 10)
    .frame(minHeight: 44)
    .contentShape(.rect)
    .opening(url)
  }

  /// The core lets only web and mail addresses through.
  private static func url(_ to: String?) -> URL? { to.flatMap(URL.init(string:)) }

  // MARK: Who

  @ViewBuilder private func people(_ event: CalendarEvent) -> some View {
    Button { withAnimation(.snappy) { guests.toggle() } } label: {
      HStack(alignment: .top, spacing: 8) {
        line(.people) {
          VStack(alignment: .leading, spacing: 0) {
            Text(who(event))
            if let counts = counts(event.answers) {
              Text(counts).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
            }
          }
        }
        Glyph(.chevronDown, 16).foregroundStyle(Tone.mutedForeground)
          .rotationEffect(.degrees(guests ? 180 : 0))
          .frame(height: 44)
      }
      .contentShape(.rect)
    }
    .buttonStyle(.plain)
    .accessibilityElement(children: .combine)
    .accessibilityValue(guests ? Text("Expanded") : Text("Collapsed"))
    .accessibilityIdentifier("event guests")
    if guests {
      VStack(alignment: .leading, spacing: 0) {
        ForEach(
          Array(([event.organizer].compactMap { $0 } + event.guests).enumerated()), id: \.offset
        ) { _, guest in
          HStack(spacing: 8) {
            Text(verbatim: guest.name).type(Typography.body).lineLimit(1)
              .foregroundStyle(Self.url(guest.mail) == nil ? Tone.foreground : Tone.primaryText)
            Spacer(minLength: 0)
            Text(about(guest)).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
          }
          .frame(minHeight: 44)
          .contentShape(.rect)
          .opening(Self.url(guest.mail))
        }
      }
      .padding(.leading, 28)
    }
  }

  private func who(_ event: CalendarEvent) -> String {
    let more = event.guests.count
    guard let organizer = event.organizer else { return String(localized: "\(more) guests") }
    let name = String(localized: "\(organizer.name) (organizer)")
    return more == 0 ? name : name + " " + String(localized: "+ \(more) guests")
  }

  private func counts(_ answers: CalendarEvent.Answers) -> String? {
    var all: [String] = []
    if answers.yes > 0 { all.append(String(localized: "\(answers.yes) yes")) }
    if answers.no > 0 { all.append(String(localized: "\(answers.no) no")) }
    if answers.maybe > 0 { all.append(String(localized: "\(answers.maybe) maybe")) }
    return all.isEmpty ? nil : all.joined(separator: " · ")
  }

  private func about(_ guest: CalendarEvent.Guest) -> String {
    [guest.organizer ? String(localized: "organizer") : nil, guest.status.map(Self.answer)]
      .compactMap { $0 }.joined(separator: " · ")
  }

  private static func answer(_ answer: String) -> String {
    switch answer {
    case "yes": String(localized: "yes")
    case "no": String(localized: "no")
    case "maybe": String(localized: "maybe")
    default: String(localized: "no answer")
    }
  }

  private static func words(_ parts: [CalendarEvent.Part]) -> AttributedString {
    parts.reduce(into: AttributedString()) { all, part in
      var words = AttributedString(part.text)
      if let href = part.href { words.link = URL(string: href) }
      all += words
    }
  }

  // MARK: What can be done with it

  private func does(_ event: CalendarEvent) -> some View {
    VStack(spacing: 8) {
      if let join = event.joinUrl.flatMap(URL.init(string:)) {
        if let service = event.joinService {
          WideButton("Join \(service)") { openURL(join) }
        } else {
          WideButton("Join video call") { openURL(join) }
        }
      }
      WideButton("Make a task", quiet: true) {
        session.makeTask(ofEvent: event.key, untitled: String(localized: "Untitled"))
        dismiss()
      }
      .accessibilityIdentifier("event to task")
      if let url = event.url.flatMap(URL.init(string:)) {
        WideButton("Open link", quiet: true) { openURL(url) }
      }
    }
  }
}

extension View {
  /// The whole of it as a link, if there's one.
  @ViewBuilder fileprivate func opening(_ url: URL?) -> some View {
    if let url { Link(destination: url) { self } } else { self }
  }
}
