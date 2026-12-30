import EnsydoKit
import SwiftUI

// @feature:habits.share
// @feature:share.routines
/// Share: who a routine is shared with, picked person by person, or the list it's in. What Share
/// does is the core's to say, under the people.
struct RoutineShareSheet: View {
  private let id: String
  private let hub: ScreenHub
  @State private var sharing: RoutineSharing
  /// Nil: as the core opens it.
  @State private var way: RoutineShare.Way?
  @State private var typed = ""
  @Environment(\.dismiss) private var dismiss

  init(id: String, session: Session) {
    self.id = id
    hub = session.hub
    _sharing = State(initialValue: RoutineSharing(id, session))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      if let sheet = sharing.sheet {
        Text("Share “\(Words.name(sheet.name))”").type(Typography.sheetTitle)
          .foregroundStyle(Tone.foreground)
          .accessibilityAddTraits(.isHeader)
          .padding(.top, 28).padding(.bottom, 12).padding(.horizontal, 20)
        Picker("Share", selection: Binding { way ?? sheet.opens } set: { way = $0 }) {
          Text("With people").tag(RoutineShare.Way.people)
          Text("In a list").tag(RoutineShare.Way.list)
        }
        .pickerStyle(.segmented)
        .labelsHidden()
        .padding(.horizontal, 16).padding(.bottom, 8)
        switch way ?? sheet.opens {
        case .people: people(sheet)
        case .list: RoutinePlaces(id: id, hub: hub)
        }
      }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.card)
    .onAppear { sharing.start() }
    .onDisappear { sharing.stop() }
    .onChange(of: sharing.missing) { if sharing.missing { dismiss() } }
  }

  @ViewBuilder private func people(_ sheet: RoutineShare) -> some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        VStack(alignment: .leading, spacing: 0) {
          ForEach(sheet.people) { row($0, sheet.via) }
        }
        FieldAndButton(
          "Email address", $typed, button: "Add", ready: typed.contains("@"), quiet: true,
          email: true, id: "share routine email"
        ) {
          sharing.add(typed)
          typed = ""
        }
        if let note = sheet.note { says(note, "share note") }
        if !sheet.byEmail.isEmpty {
          Text("An invitation goes to \(Words.names(sheet.byEmail)) when you share.")
            .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        }
        if let note = sheet.watchNote { says(note, "watch note") }
        if sheet.inList { ModeChoice(mode: sheet.mode) { sharing.count($0) } }
        if let widen = sheet.widen {
          VStack(spacing: 6) {
            WideButton(
              "Add \(Words.names(widen.names)) to all of \(Words.name(widen.listName)) instead",
              quiet: true
            ) { share(widen: true) }
            .disabled(!sharing.canShare)
            .accessibilityIdentifier("share all of the list")
            Text("They’d see every task in it.")
              .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          }
        }
      }
      .padding(.horizontal, 16).padding(.bottom, 12)
      .frame(maxWidth: .infinity, alignment: .leading)
      .disabled(!sharing.ready)
    }
    .scrollBounceBehavior(.basedOnSize)
    .scrollDismissesKeyboard(.interactively)
    WideButton(name(sheet.action)) { share() }
      .disabled(!sharing.canShare)
      .accessibilityIdentifier("share routine now")
      .padding(.horizontal, 16).padding(.vertical, 12)
  }

  private func share(widen: Bool = false) {
    if sharing.share(widen: widen) { dismiss() }
  }

  private func name(_ action: RoutineShare.Action) -> LocalizedStringKey {
    switch action {
    case .save: "Save"
    case .shareWith(1, let who?): "Share with \(Words.name(who))"
    case .shareWith(let count, _): "Share with \(count) people"
    case .moveTo(let list?): "routine.moveTo \(Words.name(list))"
    case .moveTo(nil): "Move to Only me"
    case .share: "Share"
    }
  }

  private func row(_ who: RoutineShare.Person, _ via: String?) -> some View {
    let ticked = sharing.ticked(who)
    let name = Words.name(who.name)
    return VStack(alignment: .leading, spacing: 0) {
      Button { sharing.tick(who) } label: {
        HStack(spacing: 12) {
          if who.byEmail {
            Tone.fillQuiet.frame(width: 32, height: 32).clipShape(.circle)
              .overlay { Glyph(.mail, 16).foregroundStyle(Tone.mutedForeground) }
          } else {
            Face(avatar: who.avatar, size: 32)
          }
          VStack(alignment: .leading, spacing: 0) {
            Text(verbatim: who.inList && via != nil ? "\(name) · \(Words.name(via ?? ""))" : name)
              .type(Typography.rowMedium).foregroundStyle(Tone.foreground).lineLimit(1)
            if let email = who.email {
              Text(email).type(Typography.xs).foregroundStyle(Tone.mutedForeground).lineLimit(1)
            }
          }
          Spacer(minLength: 0)
          if ticked { Glyph(.check, 18).foregroundStyle(Tone.primaryText) }
        }
        .frame(minHeight: 52)
        .contentShape(.rect)
      }
      .buttonStyle(.plain)
      .accessibilityAddTraits(ticked ? .isSelected : [])
      .accessibilityIdentifier("share with \(who.name)")
      if ticked, !who.byEmail {
        Picker(
          "\(name): does it too or watches",
          selection: Binding { sharing.watches(who) } set: { sharing.set(who, watches: $0) }
        ) {
          Text("Does it too").tag(false)
          Text("Watches").tag(true)
        }
        .pickerStyle(.segmented)
        .labelsHidden()
        .padding(.leading, 44).padding(.bottom, 8)
      }
    }
    .sensoryFeedback(.selection, trigger: ticked)
  }

  /// What leads is said stronger.
  private func says(_ note: [RoutineShare.Note], _ id: String) -> some View {
    note.enumerated().reduce(Text(verbatim: "")) { all, one in
      let words = Text(verbatim: (one.offset == 0 ? "" : " ") + Words.shares(one.element))
      return Text(
        "\(all)\(one.element.leads ? words.foregroundStyle(Tone.foreground).fontWeight(.medium) : words)")
    }
    .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
    .accessibilityIdentifier(id)
  }
}
