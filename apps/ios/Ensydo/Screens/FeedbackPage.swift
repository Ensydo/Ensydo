import EnsydoKit
import PhotosUI
import SwiftUI

extension FeedbackDevice {
  /// This phone's: the versions, its model's name and the languages.
  @MainActor static var own: FeedbackDevice {
    var machine = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] ?? ""
    if machine.isEmpty {
      var system = utsname()
      uname(&system)
      machine = withUnsafeBytes(of: &system.machine) {
        String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self)
      }
    }
    return FeedbackDevice(
      version: Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "",
      platform: "iOS \(UIDevice.current.systemVersion) (iPhone app)",
      device: machine.isEmpty ? nil : machine,
      language: "\(locale) (\(Locale.preferredLanguages.first ?? locale))")
  }

  /// The app's language, by the web's names.
  static var locale: String {
    Bundle.main.preferredLocalizations.first?.hasPrefix("de") == true ? "de" : "en"
  }
}

/// Settings › Feedback: writing to the Ensydo team, and what was sent with the answers.
// @feature:feedback.thread
struct FeedbackPage: View {
  let feedback: Feedback
  @State private var writing = Launch.feedback
  @State private var open: String?

  var body: some View {
    List {
      SettingsGroup {
        Text(
          "Something broken, missing or odd? Tell us here: a person reads every message and replies in the app."
        )
        .foregroundStyle(Tone.mutedForeground)
        .padding(.top, 6)
        WideButton("Send feedback") {
          // One sent after its form was closed isn't thanked for in the next.
          feedback.begin()
          writing = true
        }
          .accessibilityIdentifier("write feedback")
          .padding(.bottom, 6)
      }
      if !feedback.threads.isEmpty {
        SettingsGroup("Your feedback") {
          ForEach(feedback.threads) { thread in
            Button { open = thread.id } label: {
              ThreadRow(thread: thread, unread: feedback.unread.contains(thread.id))
            }
            .accessibilityIdentifier("feedback thread")
          }
        }
      }
    }
    .settingsList()
    // Replies are asked for while the page is open, and at once as a thread opens; the core sees to
    // it that the server isn't asked too often.
    .task(id: open) {
      while !Task.isCancelled {
        feedback.look(open)
        try? await Task.sleep(for: .seconds(60))
      }
    }
    .sheet(isPresented: $writing, onDismiss: { feedback.begin() }) {
      FeedbackForm(feedback: feedback).escapes()
    }
    .sheet(item: Binding { feedback.threads.first { $0.id == open } } set: { open = $0?.id }) {
      ThreadSheet(id: $0.id, feedback: feedback).escapes()
    }
  }
}

private struct ThreadRow: View {
  let thread: FeedbackThread
  let unread: Bool

  var body: some View {
    HStack(spacing: 12) {
      VStack(alignment: .leading, spacing: 4) {
        Text(verbatim: thread.messages.first?.text ?? "")
          .type(unread ? Typography.rowSemibold : Typography.row).foregroundStyle(Tone.foreground)
          .lineLimit(1)
        HStack(spacing: 8) {
          ThreadStatus(thread: thread)
          if let day = Words.moment(thread.messages.last?.at ?? thread.createdAt) {
            Text(day, format: .dateTime.day().month().year())
              .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          }
        }
      }
      Spacer(minLength: 0)
      if unread { NewReply() }
      Glyph(.chevronRight, 14).foregroundStyle(Tone.mutedForeground)
    }
    .padding(.vertical, 4)
    .contentShape(.rect)
    .accessibilityElement(children: .combine)
  }
}

/// A reply that wasn't seen.
struct NewReply: View {
  var body: some View {
    Circle().fill(Tone.primary).frame(width: 8, height: 8).accessibilityLabel("New reply")
  }
}

private struct ThreadStatus: View {
  let thread: FeedbackThread

  private var look: (words: String, tone: Color) {
    switch thread.status {
    case "waiting": (String(localized: "Waiting to send"), Tone.mutedForeground)
    case "failed": (String(localized: "Not sent"), Tone.destructive)
    case "replied": (String(localized: "Replied"), Tone.primaryText)
    case "fixed": (String(localized: "Fixed in \(thread.fixedIn ?? "")"), Tone.success)
    default: (String(localized: "Sent"), Tone.mutedForeground)
    }
  }

  var body: some View {
    Text(verbatim: look.words).type(Typography.xs).foregroundStyle(look.tone)
      .padding(.horizontal, 8).padding(.vertical, 2)
      .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
      .accessibilityIdentifier("feedback status")
  }
}

/// One thread: yours at the right, the team's at the left, and a field to answer.
private struct ThreadSheet: View {
  let id: String
  let feedback: Feedback
  @Environment(\.dismiss) private var dismiss
  @State private var answer = ""
  /// The messages there were when Send was tapped: the text goes once the answer is among them, so
  /// that one the phone couldn't keep stays to send again.
  @State private var before: Set<String>?

  private var thread: FeedbackThread? { feedback.threads.first { $0.id == id } }

  var body: some View {
    VStack(spacing: 0) {
      HStack(spacing: 12) {
        Text("Your feedback").type(Typography.sheetTitle).foregroundStyle(Tone.foreground)
          .accessibilityAddTraits(.isHeader)
        Spacer(minLength: 0)
        TextAction("Done") { dismiss() }
      }
      .padding(.horizontal, 16)
      .padding(.top, 12)
      if let thread {
        ScrollView {
          VStack(spacing: 16) {
            HStack(spacing: 8) {
              ThreadStatus(thread: thread)
              if let began = Words.moment(thread.createdAt) {
                Text("Started \(Formats.shared.moment(began))")
                  .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
              }
              Spacer(minLength: 0)
            }
            ForEach(thread.messages) { Message(message: $0) }
          }
          .padding(16)
        }
        .defaultScrollAnchor(.bottom)
        .scrollBounceBehavior(.basedOnSize)
        .scrollDismissesKeyboard(.interactively)
        .onChange(of: thread.messages.count, initial: true) { feedback.seen(id) }
        .onChange(of: thread.messages) { _, now in
          if let had = before, now.contains(where: { !$0.team && !had.contains($0.id) }) {
            answer = ""
            before = nil
          }
        }
        composer(thread)
      }
    }
    .background(Tone.ground)
    .presentationDetents([.large])
    .presentationDragIndicator(.visible)
    .presentationBackground(Tone.ground)
    .unsaved(!answer.allSatisfy(\.isWhitespace))
    .task(id: before) {
      guard before != nil else { return }
      try? await Task.sleep(for: .seconds(3))
      if !Task.isCancelled { before = nil }
    }
  }

  private func composer(_ thread: FeedbackThread) -> some View {
    VStack(spacing: 12) {
      FeedbackText("Answer", $answer, lines: 1...5, id: "feedback answer")
      WideButton("Send") {
        before = Set(thread.messages.map(\.id))
        feedback.answer(id, answer)
      }
      .disabled(before != nil || answer.allSatisfy(\.isWhitespace))
      .accessibilityIdentifier("send answer")
    }
    .padding(16)
    .background(Tone.cardsCard)
  }

  private struct Message: View {
    let message: FeedbackThread.Message

    private var who: String {
      message.team ? String(localized: "Ensydo team") : String(localized: "You (feedback)")
    }

    private var state: String {
      if message.waiting { return String(localized: "Waiting to send") }
      if message.failed { return String(localized: "Not sent") }
      return Words.moment(message.at).map { Formats.shared.moment($0) } ?? ""
    }

    private var attached: [String] {
      (message.screenshot ? [String(localized: "Screenshot")] : [])
        + (message.error ? [String(localized: "Error")] : [])
    }

    var body: some View {
      VStack(alignment: message.team ? .leading : .trailing, spacing: 4) {
        Text(verbatim: "\(who) · \(state)")
        .type(Typography.xs)
        .foregroundStyle(message.failed ? Tone.destructive : Tone.mutedForeground)
        Text(verbatim: message.text).type(Typography.body).foregroundStyle(Tone.foreground)
          .textSelection(.enabled)
          .padding(.horizontal, 14).padding(.vertical, 10)
          .background(
            message.team ? AnyShapeStyle(Tone.cardsCard) : AnyShapeStyle(Tone.primary.opacity(0.12)),
            in: .rect(cornerRadius: Corner.card, style: .continuous))
        if !attached.isEmpty {
          HStack(spacing: 4) {
            Glyph(.attachment, 12)
            Text(verbatim: attached.joined(separator: " · ")).type(Typography.xs)
          }
          .foregroundStyle(Tone.mutedForeground)
        }
      }
      .padding(message.team ? .trailing : .leading, 40)
      .frame(maxWidth: .infinity, alignment: message.team ? .leading : .trailing)
      .accessibilityElement(children: .combine)
    }
  }
}

/// Several lines to write in, at most as many letters as the server takes.
private struct FeedbackText: View {
  let hint: LocalizedStringKey
  @Binding var text: String
  let lines: ClosedRange<Int>
  let id: String
  @FocusState private var typing: Bool

  init(_ hint: LocalizedStringKey, _ text: Binding<String>, lines: ClosedRange<Int>, id: String) {
    self.hint = hint
    _text = text
    self.lines = lines
    self.id = id
  }

  var body: some View {
    TextField(
      hint, text: $text, prompt: Text(hint).foregroundStyle(Tone.mutedForeground), axis: .vertical
    )
    .lineLimit(lines)
    .type(Typography.input)
    .foregroundStyle(Tone.foreground)
    .focused($typing)
    .accessibilityIdentifier(id)
    .padding(12)
    .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
    .contentShape(.rect)
    .onTapGesture { typing = true }
    .onChange(of: text) {
      if text.unicodeScalars.count > Feedback.longest {
        text = String(String.UnicodeScalarView(text.unicodeScalars.prefix(Feedback.longest)))
      }
    }
  }
}

/// The system's picker makes its label off the main actor, where `type` can't be called: a view of
/// its own can be made there.
private struct PickerLabel: View {
  let name: LocalizedStringResource
  let icon: Icon
  let busy: Bool

  nonisolated init(_ name: LocalizedStringResource, _ icon: Icon, busy: Bool) {
    self.name = name
    self.icon = icon
    self.busy = busy
  }

  var body: some View {
    HStack(spacing: 8) {
      if busy { ProgressView() } else { Glyph(icon, 18) }
      Text(name).type(Typography.bodyMedium)
    }
    .foregroundStyle(Tone.primaryText)
    .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
    .contentShape(.rect)
  }
}

/// Writing to the team: the text, a screenshot, what goes along, where it goes and how they answer.
// @feature:feedback.send
private struct FeedbackForm: View {
  @Bindable var feedback: Feedback
  @Environment(Session.self) private var session
  @Environment(\.dismiss) private var dismiss
  @State private var details = false
  @State private var picked: PhotosPickerItem?
  @State private var reading = false
  @State private var unreadable = false
  @State private var redacting = false
  @State private var taking = false
  /// Taken, and not the form's before its Done.
  @State private var taken: ViewShot?
  @State private var untaken = false
  @FocusState private var typing: String?
  private let device = FeedbackDevice.own

  private var account: String? { session.feedbackEmail }

  var body: some View {
    Group {
      if feedback.end == .sent || feedback.end == .kept {
        thanks(kept: feedback.end == .kept)
      } else {
        form
      }
    }
    .unsaved(!feedback.text.isEmpty || feedback.picture != nil)
  }

  private func thanks(kept: Bool) -> some View {
    VStack(spacing: 12) {
      Glyph(.check, 28).foregroundStyle(Tone.primaryText)
      Text(kept ? "Saved. It sends when you’re online." : "Thanks! We’ll reply here.")
        .type(Typography.rowSemibold).foregroundStyle(Tone.foreground)
      Text(
        kept
          ? "Settings › Feedback shows it as “Waiting to send”."
          : "Settings › Feedback has the thread."
      )
      .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
    }
    .multilineTextAlignment(.center)
    .frame(maxWidth: .infinity)
    .padding(.horizontal, 24)
    .padding(.vertical, 40)
    .accessibilityElement(children: .combine)
    .accessibilityIdentifier("feedback sent")
    .fitted(on: Tone.ground)
    .task {
      AccessibilityNotification.ScreenChanged().post()
      try? await Task.sleep(for: .seconds(1.8))
      if !Task.isCancelled { dismiss() }
    }
  }

  private var form: some View {
    SheetForm("Send feedback") { dismiss() } content: {
      FormCard {
        FeedbackText(
          "What happened, or what’s missing?", $feedback.text, lines: 5...12, id: "feedback text")
        screenshot
      }
      // What's sent is emptied then: nothing is added to it meanwhile.
      .disabled(feedback.sending)
      FormCard {
        Toggle(isOn: $feedback.withDevice) {
          Text("Include device info").type(Typography.row).foregroundStyle(Tone.foreground)
        }
        .tint(Tone.primary)
        .accessibilityIdentifier("feedback device")
        Button {
          withAnimation(.snappy) { details.toggle() }
        } label: {
          HStack(spacing: 6) {
            Text("See what’s sent").type(Typography.bodyMedium)
            Glyph(details ? .chevronUp : .chevronDown, 14)
          }
          .foregroundStyle(Tone.primaryText)
          .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
          .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("feedback details")
        if details { sent }
      }
      if account == nil {
        FormCard {
          FormField(
            "Email, if you’d like a reply there too", $feedback.email, .email, id: "feedback email",
            focus: $typing)
        }
      }
      VStack(alignment: .leading, spacing: 8) {
        line(
          .safe,
          session.server == nil
            ? "Local mode sends only this, when you tap Send, and then checks for our reply."
            : "Goes to the Ensydo team at ensydo.com. Not shared with anyone else.")
        if let account {
          line(.mail, "We reply here, and by email to \(Self.masked(account)).")
        } else {
          line(.comment, "We reply here in the app.")
        }
      }
      .padding(.horizontal, 4)
      FormError(words: problem)
      FormButton("Send", busy: feedback.sending) {
        typing = nil
        Task {
          await feedback.go(
            device: device, locale: FeedbackDevice.locale, account: account != nil)
        }
      }
      .disabled(!feedback.ready || reading || taking || taken != nil)
      .accessibilityIdentifier("send feedback")
    }
    .task {
      if let sample = Launch.feedbackPicture, feedback.picture == nil {
        await use(try? Data(contentsOf: URL(filePath: sample)))
      }
    }
  }

  private var problem: String? {
    switch feedback.end {
    case .refused:
      String(
        localized: "The server didn’t take this. Check the email address, or try again later.")
    case .later: String(localized: "That didn’t work. Try again in a moment.")
    default: nil
    }
  }

  private func line(_ icon: Icon, _ words: LocalizedStringKey) -> some View {
    HStack(alignment: .top, spacing: 10) {
      Glyph(icon, 16).padding(.top, 1)
      Text(words).type(Typography.meta).fixedSize(horizontal: false, vertical: true)
    }
    .foregroundStyle(Tone.mutedForeground)
  }

  /// Its first letter, then dots.
  private static func masked(_ email: String) -> String {
    let parts = email.split(separator: "@", maxSplits: 1)
    guard parts.count == 2, let first = parts[0].first else { return email }
    return "\(first)•••@\(parts[1])"
  }

  // MARK: What goes

  private var sent: some View {
    VStack(alignment: .leading, spacing: 4) {
      if feedback.withDevice {
        SentFact("App version", device.version)
        SentFact("Platform", device.platform)
        if let model = device.device { SentFact("Device", model) }
        SentFact("Language", device.language)
        SentFact(
          "Mode",
          session.server.map { String(localized: "Synced (\($0.host() ?? $0.absoluteString))") }
            ?? String(localized: "Local (no account)"))
      } else {
        Text(
          feedback.picture == nil
            ? "Only your message. No device info."
            : "Only your message and the screenshot. No device info.")
      }
      Text(
        feedback.picture == nil
          ? "Never sent: tasks, list names, tags, comments, files or keys."
          : "The screenshot goes as you see it, without what you black out. Nothing else is sent of your tasks, lists, tags, comments, files or keys."
      )
      .padding(.top, 4)
    }
    .type(Typography.meta)
    .foregroundStyle(Tone.mutedForeground)
    .fixedSize(horizontal: false, vertical: true)
    .padding(12)
    .frame(maxWidth: .infinity, alignment: .leading)
    .background(Tone.fillQuiet, in: .rect(cornerRadius: Corner.control, style: .continuous))
  }

  // MARK: The screenshot

  // @feature:feedback.screenshot-redact
  @ViewBuilder private var screenshot: some View {
    if let data = feedback.picture, let image = UIImage(data: data) {
      HStack(alignment: .center, spacing: 12) {
        Image(uiImage: image).resizable().scaledToFit()
          .frame(maxWidth: 72, maxHeight: 112)
          .clipShape(.rect(cornerRadius: Corner.control, style: .continuous))
          .accessibilityLabel("Screenshot")
        VStack(alignment: .leading, spacing: 0) {
          TextAction("Black out private parts") { redacting = true }
            .accessibilityIdentifier("black out")
          TextAction("Remove screenshot") { feedback.picture = nil }
        }
      }
      .disabled(feedback.sending)
      .sheet(isPresented: $redacting) {
        BlackOut(image: image) { feedback.picture = $0 }
      }
    } else {
      VStack(alignment: .leading, spacing: 2) {
        Button(action: take) { PickerLabel("Take screenshot", .phone, busy: taking) }
          .buttonStyle(.plain)
          .accessibilityIdentifier("take screenshot")
        Text("Your tasks’ and lists’ text is greyed out, and you see it before it’s sent.")
          .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
          .fixedSize(horizontal: false, vertical: true)
      }
      .disabled(taking || reading || feedback.sending)
      .sheet(item: $taken) { shot in
        BlackOut(image: shot.greyed, shown: shot.shown) { feedback.picture = $0 }
      }
      PhotosPicker(selection: $picked, matching: .images) { [reading] in
        PickerLabel("Add screenshot", .picture, busy: reading)
      }
      .buttonStyle(.plain)
      .disabled(taking || reading || feedback.sending)
      .accessibilityIdentifier("add screenshot")
      .task(id: picked) {
        guard let picked else { return }
        reading = true
        await use(try? await picked.loadTransferable(type: Data.self))
        self.picked = nil
      }
    }
    if unreadable { FormError(words: String(localized: "Couldn’t read the picture.")) }
    if untaken { FormError(words: String(localized: "Couldn’t take a screenshot.")) }
  }

  // @feature:feedback.screenshot-take
  private func take() {
    typing = nil
    (taking, unreadable, untaken) = (true, false, false)
    Task {
      taken = await ViewShot.take(words: session.hub.words())
      (taking, untaken) = (false, taken == nil)
    }
  }

  private func use(_ data: Data?) async {
    (reading, untaken) = (true, false)
    let ready = await Task.detached {
      data.flatMap { UIImage(data: $0) }.flatMap { Shot.jpeg($0) }
    }.value
    reading = false
    unreadable = ready == nil
    if let ready { feedback.picture = ready }
  }
}

/// A screenshot as it goes: drawn anew, so that nothing is left of what's black, nor of the place
/// and the camera a photo tells of.
enum Shot {
  /// The most the server takes.
  nonisolated static let most = 2 * 1024 * 1024

  /// `boxes`: what to black out, in shares of its width and height.
  nonisolated static func jpeg(_ image: UIImage, black boxes: [CGRect] = []) -> Data? {
    let whole = CGSize(
      width: image.size.width * image.scale, height: image.size.height * image.scale)
    guard whole.width >= 1, whole.height >= 1 else { return nil }
    var scale = min(1, 3000 / max(whole.width, whole.height))
    for quality in [0.85, 0.7, 0.55, 0.4, 0.4, 0.4] {
      let size = CGSize(
        width: max(1, (whole.width * scale).rounded()),
        height: max(1, (whole.height * scale).rounded()))
      let format = UIGraphicsImageRendererFormat()
      format.scale = 1
      format.opaque = true
      let data = UIGraphicsImageRenderer(size: size, format: format)
        .jpegData(withCompressionQuality: quality) { context in
          UIColor.white.setFill()
          context.fill(CGRect(origin: .zero, size: size))
          image.draw(in: CGRect(origin: .zero, size: size))
          UIColor.black.setFill()
          for box in boxes {
            context.fill(
              CGRect(
                x: box.minX * size.width, y: box.minY * size.height, width: box.width * size.width,
                height: box.height * size.height
              ).integral)
          }
        }
      if data.count <= most { return data }
      scale *= 0.8
    }
    return nil
  }
}

/// The screenshot, to drag black boxes over what's private.
// @feature:feedback.screenshot-redact
private struct BlackOut: View {
  let image: UIImage
  /// The same with the user's text, when `image` is one the app took and greyed out.
  var shown: UIImage?
  let done: (Data) -> Void
  // @feature:feedback.screenshot-take
  @State private var withText = false
  @Environment(\.dismiss) private var dismiss
  /// In shares of the picture's width and height.
  @State private var boxes: [CGRect] = []
  @State private var drawing: CGRect?
  @State private var busy = false
  @State private var failed = false

  /// The one that would go.
  private var picture: UIImage { withText ? shown ?? image : image }

  var body: some View {
    VStack(spacing: 16) {
      HStack(spacing: 12) {
        TextAction("Cancel") { dismiss() }
        Spacer(minLength: 0)
        TextAction("Undo") { _ = boxes.popLast() }
          .disabled(boxes.isEmpty).opacity(boxes.isEmpty ? 0.4 : 1)
        TextAction("Done") { finish() }.disabled(busy)
          .accessibilityIdentifier("blacked out")
      }
      Text(
        shown != nil && !withText
          ? "Your own text is greyed out. Drag over anything else private to black it out. Only this copy is sent."
          : "Drag over anything private to black it out. Only this copy is sent."
      )
        .type(Typography.meta).foregroundStyle(Tone.mutedForeground)
        .frame(maxWidth: .infinity, alignment: .leading)
        // Larger, and there'd be no room to see what goes.
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
      if failed {
        FormError(
          words: String(localized: "Couldn’t black it out. Try again, or remove the screenshot."))
      }
      Image(uiImage: picture).resizable().scaledToFit()
        .overlay {
          GeometryReader { place in
            let size = place.size
            ZStack(alignment: .topLeading) {
              Color.clear.contentShape(.rect)
              ForEach(Array((boxes + (drawing.map { [$0] } ?? [])).enumerated()), id: \.offset) {
                Rectangle().fill(.black)
                  .frame(width: $1.width * size.width, height: $1.height * size.height)
                  .offset(x: $1.minX * size.width, y: $1.minY * size.height)
              }
            }
            .gesture(
              DragGesture(minimumDistance: 2)
                .onChanged { drawing = Self.box($0, size) }
                .onEnded {
                  boxes.append(Self.box($0, size))
                  drawing = nil
                })
          }
        }
        .accessibilityLabel("Screenshot")
        .accessibilityIdentifier("feedback picture")
        .frame(maxWidth: .infinity, maxHeight: .infinity)
      if shown != nil {
        Toggle(isOn: $withText) {
          Text("Show task and list text").type(Typography.row).foregroundStyle(Tone.foreground)
        }
        .tint(Tone.primary)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
        .disabled(busy)
        .accessibilityIdentifier("show own text")
      }
    }
    .padding(16)
    .background(Tone.ground)
    .presentationDetents([.large])
    .presentationBackground(Tone.ground)
    // A drag over the picture draws; it doesn't close the sheet.
    .interactiveDismissDisabled()
  }

  private static func box(_ drag: DragGesture.Value, _ size: CGSize) -> CGRect {
    func share(_ at: CGPoint) -> CGPoint {
      CGPoint(x: min(1, max(0, at.x / size.width)), y: min(1, max(0, at.y / size.height)))
    }
    let (a, b) = (share(drag.startLocation), share(drag.location))
    return CGRect(
      x: min(a.x, b.x), y: min(a.y, b.y), width: abs(a.x - b.x), height: abs(a.y - b.y))
  }

  private func finish() {
    // One the app took isn't the form's yet.
    if boxes.isEmpty, shown == nil { return dismiss() }
    busy = true
    let (image, boxes) = (picture, boxes)
    Task {
      let ready = await Task.detached { Shot.jpeg(image, black: boxes) }.value
      busy = false
      failed = ready == nil
      if let ready {
        done(ready)
        dismiss()
      }
    }
  }
}
