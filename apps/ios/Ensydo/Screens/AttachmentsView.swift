import EnsydoKit
import ImageIO
import QuickLook
import SwiftUI

/// What gives an edited file its place, that of the one it was.
struct FileEdits {
  /// For a picture that's opened there.
  let picture: (Attachment, URL) -> PictureDraft
  // @feature:attachments.drawing
  let drawing: (Attachment, Picked) -> Void
  /// An edited picture is being written.
  var writing: (Bool) -> Void = { _ in }
}

extension Files {
  /// For those of a task or comment that's added already.
  func edits(on item: String) -> FileEdits {
    FileEdits(
      picture: { file, opened in self.draft(of: file, on: item, from: opened) },
      drawing: { old, file in self.replace(old.id, on: item, with: file) })
  }
}

/// A task's files on its card, and those on their way to it.
// @feature:attachments.add
struct AttachmentsView: View {
  let card: TaskCard
  /// Takes one off a task that isn't added yet.
  var letGo: ((Attachment) -> Void)?
  /// `FilesView.edited`.
  var edited: FileEdits?
  @Environment(Session.self) private var session

  /// Whether there's anything to show.
  static func shown(_ card: TaskCard, _ files: Files) -> Bool {
    !card.attachments.isEmpty || files.problems[card.id] != nil
      || files.uploads.contains { $0.item == card.id }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Attachments").type(Typography.label).foregroundStyle(Tone.mutedForeground)
        .accessibilityAddTraits(.isHeader)
      FilesView(
        files: card.attachments, item: card.id,
        remove: letGo
          ?? (card.viewOnly == true ? nil : { session.files.remove($0.id, from: card.id) }),
        edited: edited)
    }
  }
}

/// A file on its way: how far it is, or why it failed.
private struct UploadRow: View {
  let upload: Upload
  @Environment(Session.self) private var session

  var body: some View {
    HStack(spacing: 8) {
      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: 8) {
          Text(upload.problem == nil ? "Uploading \(upload.file.name)…" : "\(upload.file.name)")
            .type(Typography.body).lineLimit(1).truncationMode(.middle)
            .foregroundStyle(Tone.mutedForeground)
          Spacer(minLength: 0)
          if upload.problem == nil {
            Text(upload.share, format: .percent.precision(.fractionLength(0)))
              .type(Typography.xs).monospacedDigit().foregroundStyle(Tone.mutedForeground)
          }
        }
        if let problem = upload.problem {
          Problem(verbatim: Words.file(problem: problem))
        } else {
          ShareBar(share: upload.share)
        }
      }
      .accessibilityElement(children: .combine)
      if upload.problem != nil {
        Button { session.files.retry(upload) } label: {
          Glyph(.repeats, 16).foregroundStyle(Tone.primaryText)
            .frame(width: 44, height: 44).contentShape(.rect)
        }
        .accessibilityLabel("Try again")
      }
      Button { session.files.cancel(upload) } label: {
        Glyph(.close, 16).foregroundStyle(Tone.mutedForeground)
          .frame(width: 44, height: 44).contentShape(.rect)
      }
      .accessibilityLabel("Remove \(upload.file.name)")
      .padding(.trailing, -14)
    }
    .buttonStyle(.plain)
    .frame(minHeight: 44)
  }
}

/// How far something is, as a bar.
struct ShareBar: View {
  let share: Double
  var body: some View {
    GeometryReader { room in
      Capsule().fill(Tone.border)
        .overlay(alignment: .leading) {
          Capsule().fill(Tone.primary).frame(width: room.size.width * min(max(share, 0), 1))
        }
    }
    .frame(height: 4)
    .accessibilityHidden(true)
  }
}

/// Files that are there: pictures and pages as tiles, the others as rows. A tap shows one, with
/// iOS's own viewer, which also saves and shares it.
// @feature:attachments.viewer
struct FilesView: View {
  let files: [Attachment]
  /// The task or comment they're on.
  let item: String
  var remove: ((Attachment) -> Void)?
  /// Nil: they can't be edited.
  var edited: FileEdits?
  @Environment(Session.self) private var session
  @State private var opened: OpenedFile?
  /// A picture that can be edited, in the viewer that has it.
  @State private var looking: PictureViewer.Look?
  @State private var drawing: Drawing?
  @State private var opening: Task<Void, Never>?

  /// A drawing isn't: iOS has no picture of it.
  private func media(_ file: Attachment) -> Bool { file.group == .media && !file.isDrawing }
  private func tiled(_ file: Attachment) -> Bool { media(file) || file.group == .page }

  var body: some View {
    let media = files.filter(media)
    let pages = files.filter { $0.group == .page }
    let uploads = session.files.uploads.filter { $0.item == item }
    VStack(alignment: .leading, spacing: 8) {
      if !media.isEmpty { grid(media) }
      if !pages.isEmpty { grid(pages) }
      ForEach(files.filter { !tiled($0) }) { file in
        button(file) { FileRow(file: file, opening: isOpening(file)) }
      }
      if let problem = session.files.problems[item] {
        Problem(verbatim: Words.file(problem: problem, opening: true))
      }
      ForEach(uploads) { UploadRow(upload: $0) }
    }
    .animation(.snappy, value: uploads.map(\.id))
    .fullScreenCover(item: $looking) { look in
      if let edited {
        PictureViewer(look, draft: { edited.picture(look.file, look.opened.url) }, close: close) {
          save(look, $0, $1)
        }
      }
    }
    .fullScreenCover(item: $drawing) { one in DrawingEditor(drawing: one) { drawing = nil } }
    .task(id: files.first?.id) {
      if Launch.editPicture != nil, let file = files.first { open(file, editing: true) }
    }
    .quickLookPreview(.init(get: { opened?.url }, set: { if $0 == nil { close() } }))
    .onDisappear {
      opening?.cancel()
      close()
    }
  }

  private func grid(_ files: [Attachment]) -> some View {
    LazyVGrid(
      columns: Array(repeating: GridItem(.flexible(), spacing: 8, alignment: .top), count: 3),
      alignment: .leading, spacing: 8
    ) {
      ForEach(files) { file in
        button(file) { FileTile(file: file, item: item, opening: isOpening(file)) }
      }
    }
  }

  private func isOpening(_ file: Attachment) -> Bool { session.files.opening.contains(file.id) }

  private func canEdit(_ file: Attachment) -> Bool {
    edited != nil && file.group == .media && PictureFormat.editable(file.type)
  }

  private func button(_ file: Attachment, @ViewBuilder label: () -> some View) -> some View {
    Button { open(file) } label: { label() }
      .buttonStyle(.plain)
      .contextMenu {
        HeldItems {
          Button { open(file) } label: { Label { Text("open.it") } icon: { Icon.seen.image() } }
          if canEdit(file) {
            Button { open(file, editing: true) } label: {
              Label { Text("picture.edit") } icon: { Icon.edit.image() }
            }
          }
          if let remove {
            Button(role: .destructive) { remove(file) } label: {
              Label { Text("Remove attachment") } icon: { Icon.trash.image() }
            }
          }
        }
      }
      .accessibilityLabel("Open \(file.name)")
      .accessibilityValue(file.sizeWord.map(Words.size) ?? "")
      .accessibilityIdentifier("file \(file.name)")
  }

  private func open(_ file: Attachment, editing: Bool = false) {
    opening?.cancel()
    // @feature:attachments.drawing
    guard !file.isDrawing else {
      drawing = Drawing(file, of: item, session.files, place: place(for: file))
      return
    }
    opening = Task {
      // Nil too when the card went meanwhile: then nothing is left of it.
      guard let got = await session.files.open(file, of: item) else { return }
      close()
      if canEdit(file) {
        looking = .init(file: file, opened: got, editing: editing)
      } else {
        opened = got
      }
    }
  }

  /// Where what's drawn on it goes; nil: nothing is.
  private func place(for file: Attachment) -> (@MainActor (Picked, Attachment?) -> Void)? {
    guard let place = edited?.drawing else { return nil }
    return { new, old in place(old ?? file, new) }
  }

  // @feature:attachments.edit-picture
  /// The plaintext stays until the edited one is written.
  private func save(_ look: PictureViewer.Look, _ draft: PictureDraft, _ doc: PictureDoc) {
    let saved = draft.save(doc)
    looking = nil
    let files = session.files
    edited?.writing(true)
    Task {
      await saved.value
      edited?.writing(false)
      files.close(look.opened)
    }
  }

  /// The plaintext goes with the viewer.
  private func close() {
    for was in [opened, looking?.opened].compactMap(\.self) { session.files.close(was) }
    (opened, looking) = (nil, nil)
  }
}

extension Attachment {
  /// Its badge's colour.
  fileprivate var tint: Color {
    switch kind {
    case .pdf: Tints.color("red")
    case .sheet: Tints.color("green")
    case .doc: Tints.color("blue")
    case .slides, .zip: Tints.color("orange")
    case .audio: Tints.color("purple")
    case .drawing: Tints.color("pink")
    default: Tone.neutralSolid
    }
  }
}

private struct FileRow: View {
  let file: Attachment
  let opening: Bool

  var body: some View {
    HStack(spacing: 12) {
      ZStack {
        if opening {
          ProgressView()
        } else {
          Text(file.label).type(Typography.chipMedium).foregroundStyle(.white).lineLimit(1)
            .minimumScaleFactor(0.6).padding(.horizontal, 2)
            .frame(width: 36, height: 36)
            .background(file.tint, in: .rect(cornerRadius: Corner.row, style: .continuous))
        }
      }
      .frame(width: 36, height: 36)
      Text(file.name).type(Typography.body).foregroundStyle(Tone.foreground)
        .lineLimit(1).truncationMode(.middle)
      Spacer(minLength: 8)
      if let size = file.sizeWord {
        Text(Words.size(size)).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
      }
    }
    .frame(minHeight: 44)
    .contentShape(.rect)
  }
}

private struct FileTile: View {
  let file: Attachment
  let item: String
  let opening: Bool
  @Environment(Session.self) private var session
  @Environment(\.displayScale) private var scale
  @State private var picture: UIImage?

  private var page: Bool { file.group == .page }

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      Color.clear.aspectRatio(page ? 3 / 4 : 1, contentMode: .fit)
        .overlay {
          ZStack {
            Tone.muted
            if let picture {
              Image(uiImage: picture).resizable().scaledToFill()
            } else if !page {
              Glyph(file.kind == .video ? .play : .picture, 24).foregroundStyle(Tone.mutedForeground)
            }
            if opening { ProgressView() }
          }
        }
        .overlay(alignment: .bottomTrailing) {
          if page {
            Text(file.label).type(Typography.chipMedium).foregroundStyle(.white)
              .padding(.horizontal, 5).background(file.tint, in: .rect(cornerRadius: Corner.segment))
              .padding(4)
          } else if file.kind == .video, picture != nil {
            Glyph(.play, 14, filled: 1).foregroundStyle(.white).padding(6)
              .background(.black.opacity(0.45), in: .circle).padding(6)
          }
        }
        .clipShape(.rect(cornerRadius: Corner.item, style: .continuous))
        // A white page on the white card.
        .shadow(color: .black.opacity(page ? 0.12 : 0), radius: 3, y: 1)
      if page {
        Text(file.name).type(Typography.xs).foregroundStyle(Tone.foreground)
          .lineLimit(1).truncationMode(.middle).padding(.top, 4)
        if let size = file.sizeWord {
          Text(Words.size(size)).type(Typography.xs).foregroundStyle(Tone.mutedForeground)
        }
      }
    }
    .contentShape(.rect)
    .task(id: file.id) {
      picture = await Previews.shared.picture(of: file, on: item, session.files, scale: scale)
    }
  }
}

/// Small pictures of files, in memory only: what they show is the user's.
@MainActor private final class Previews {
  static let shared = Previews()
  private var pictures: [String: UIImage] = [:]
  /// Whose they are: another profile's start anew.
  private weak var files: Files?

  /// Larger ones are fetched only when they're opened.
  private static let most: Int64 = 20 << 20

  func picture(of file: Attachment, on item: String, _ files: Files, scale: CGFloat) async -> UIImage? {
    if self.files !== files {
      self.files = files
      pictures = [:]
    }
    if let known = pictures[file.id] { return known }
    switch file.kind {
    case .image, .video, .pdf, .text: break
    default: return nil
    }
    guard (file.size ?? .max) <= Self.most,
      let opened = await files.open(file, of: item, quietly: true)
    else { return nil }
    defer { files.close(opened) }
    let made: UIImage?
    switch Launch.ownTiles ? .silent : await Self.quickLook(opened.url, scale: scale) {
    case .picture(let picture): made = picture
    // What iOS can't read isn't tried in here.
    case .refused: made = nil
    case .silent:
      let url = opened.url
      made = file.kind == .image ? await Task.detached { Self.small(url, side: 200 * scale) }.value : nil
    }
    guard let picture = made else { return nil }
    if self.files === files { pictures[file.id] = picture }
    return picture
  }

  private enum Look: Sendable { case picture(UIImage), refused, silent }

  /// By iOS, outside the app. It can take seconds, and at times never answers: it isn't waited for
  /// longer, since the plaintext lies there meanwhile.
  private static func quickLook(_ url: URL, scale: CGFloat) async -> Look {
    let request = QLThumbnailGenerator.Request(
      fileAt: url, size: CGSize(width: 160, height: 200), scale: scale, representationTypes: .thumbnail)
    return await withCheckedContinuation { done in
      let answer = Answer(done)
      QLThumbnailGenerator.shared.generateBestRepresentation(for: request) { @Sendable made, _ in
        let look = made.map { Look.picture($0.uiImage) } ?? .refused
        Task { @MainActor in answer.give(look) }
      }
      Task {
        try? await Task.sleep(for: .seconds(5))
        // First, so that its own word on being cancelled doesn't count.
        if answer.give(.silent) { QLThumbnailGenerator.shared.cancel(request) }
      }
    }
  }

  /// The first one counts.
  @MainActor private final class Answer {
    private var done: CheckedContinuation<Look, Never>?
    init(_ done: CheckedContinuation<Look, Never>) { self.done = done }
    @discardableResult func give(_ look: Look) -> Bool {
      guard let done else { return false }
      self.done = nil
      done.resume(returning: look)
      return true
    }
  }

  /// A picture made small here.
  private nonisolated static func small(_ url: URL, side: CGFloat) -> UIImage? {
    CGImageSourceCreateWithURL(url as CFURL, nil).flatMap { Everyday.picture($0, side: side) }
      .map { UIImage(cgImage: $0) }
  }
}
