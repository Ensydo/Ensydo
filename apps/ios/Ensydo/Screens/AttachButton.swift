import EnsydoKit
import PDFKit
import PhotosUI
import SwiftUI
import VisionKit

/// Where a file to attach comes from.
enum AttachWay: Equatable {
  case camera, photos, files, scan, drawing, paste
  /// Dropped by another app.
  case given([Given])
}

/// The paperclip: a photo, pictures and videos, files or a scan, copied into the app at once.
// @feature:attachments.add
struct AttachButton<Label: View>: View {
  /// What a file is kept for until it's attached.
  let purpose: Files.Purpose
  /// Also set by what's dropped where the button belongs.
  @Binding var way: AttachWay?
  /// The names of those it already has.
  var beside: [String] = []
  /// While what was picked is being copied.
  var copying: Binding<Bool> = .constant(false)
  let take: ([Picked]) -> Void
  @ViewBuilder let label: Label
  /// Copying takes a moment for a video.
  @State private var busy = false

  var body: some View {
    HeldMenu {
      AttachWays { way = $0 }
    } label: {
      label.opacity(busy ? 0 : 1).overlay { if busy { ProgressView() } }
    }
    .buttonStyle(.plain)
    .disabled(busy)
    .onChange(of: busy) { copying.wrappedValue = busy }
    .accessibilityLabel("Attach a file")
    .attaching($way, for: purpose, beside: beside, copying: $busy, take: take)
  }
}

/// A menu's entries for them: those this device has.
struct AttachWays: View {
  let pick: (AttachWay) -> Void

  var body: some View {
    if UIImagePickerController.isSourceTypeAvailable(.camera) {
      item("Take a photo", .camera, .camera)
    }
    item("Choose photos or videos", .pictures, .photos)
    item("Files", .folder, .files)
    if VNDocumentCameraViewController.isSupported {
      item("Scan a document", .scan, .scan)
    }
    item("Drawing", .drawing, .drawing)
    if Clipboard.shared.holdsFile { item("Paste", .paste, .paste) }
  }

  private func item(_ name: LocalizedStringKey, _ icon: Icon, _ way: AttachWay) -> some View {
    Button { pick(way) } label: { Label { Text(name) } icon: { icon.image() } }
  }
}

extension View {
  /// Opens the picker for `way` once it's set, and copies what's picked into the app. A new drawing's
  /// name is none of those `beside` it.
  func attaching(
    _ way: Binding<AttachWay?>, for purpose: Files.Purpose, beside: [String],
    copying: Binding<Bool>, take: @escaping ([Picked]) -> Void
  ) -> some View {
    modifier(Attaching(way: way, purpose: purpose, beside: beside, busy: copying, take: take))
  }
}

private struct Attaching: ViewModifier {
  @Binding var way: AttachWay?
  let purpose: Files.Purpose
  let beside: [String]
  @Binding var busy: Bool
  let take: ([Picked]) -> Void
  @Environment(Session.self) private var session
  @State private var photos = false
  @State private var picked: [PhotosPickerItem] = []
  @State private var files = false
  @State private var camera: Camera?
  @State private var drawing: Drawing?
  @State private var failed = false

  private enum Camera: String, Identifiable {
    case photo, scan
    var id: Self { self }
  }

  func body(content: Content) -> some View {
    content
      .onChange(of: way) {
        switch way {
        case .camera: camera = .photo
        case .photos: photos = true
        case .files: files = true
        case .scan: camera = .scan
        // @feature:attachments.drawing
        case .drawing:
          let name = Drawing.free(String(localized: "Drawing"), beside: beside)
          drawing = Drawing(new: name, for: purpose, session.files) { file, _ in take([file]) }
        // Read only now: iOS asks the user first.
        case .paste: fetch(Given.files(UIPasteboard.general.itemProviders))
        case .given(let files): fetch(files)
        case nil: return
        }
        way = nil
      }
      .photosPicker(
        isPresented: $photos, selection: $picked, selectionBehavior: .ordered,
        preferredItemEncoding: .compatible)
      .onChange(of: picked) {
        guard !picked.isEmpty else { return }
        let items = picked
        picked = []
        let purpose = purpose
        copy(items) { item, files in
          guard let at = try? await item.loadTransferable(type: Copied.self) else { return nil }
          defer { try? FileManager.default.removeItem(at: at.url.deletingLastPathComponent()) }
          return await files.take(at.url, for: purpose)
        }
      }
      .fileImporter(isPresented: $files, allowedContentTypes: [.item], allowsMultipleSelection: true) {
        switch $0 {
        case .success(let urls):
          let purpose = purpose
          copy(urls) { await $1.take($0, for: purpose) }
        case .failure: failed = true
        }
      }
      .fullScreenCover(item: $camera) { which in
        Group {
          switch which {
          case .photo: PhotoCamera { taken($0, .photo) }
          case .scan: Scanner { taken($0, .scan) }
          }
        }
        .ignoresSafeArea()
      }
      .fullScreenCover(item: $drawing) { one in DrawingEditor(drawing: one) { drawing = nil } }
      .alert("This file couldn’t be loaded.", isPresented: $failed) {}
  }

  private func fetch(_ given: [Given]) {
    guard !given.isEmpty else { return failed = true }
    let purpose = purpose
    copy(given) { file, files in
      guard let at = await file.url else { return nil }
      defer { try? FileManager.default.removeItem(at: at.deletingLastPathComponent()) }
      return await files.take(at, for: purpose)
    }
  }

  private func copy<Source: Sendable>(
    _ sources: [Source], _ one: @escaping (Source, Files) async -> Picked?
  ) {
    let files = session.files
    busy = true
    Task {
      var got: [Picked] = []
      for source in sources {
        if let file = await one(source, files) { got.append(file) } else { failed = true }
      }
      busy = false
      if !got.isEmpty { take(got) }
    }
  }

  private func taken(_ data: Data?, _ which: Camera) {
    camera = nil
    guard let data else { return }
    // Dots, not colons: it's a file's name.
    let at = Date.now.formatted(
      Date.VerbatimFormatStyle(
        format:
          "\(year: .defaultDigits)-\(month: .twoDigits)-\(day: .twoDigits) \(hour: .twoDigits(clock: .twentyFourHour, hourCycle: .zeroBased)).\(minute: .twoDigits)",
        timeZone: .current, calendar: .init(identifier: .gregorian)))
    let purpose = purpose
    copy([data]) { data, files in
      which == .photo
        ? await files.take(data, name: String(localized: "Photo \(at)") + ".jpg", type: "image/jpeg", for: purpose)
        : await files.take(
          data, name: String(localized: "Scan \(at)") + ".pdf", type: "application/pdf", for: purpose)
    }
  }
}

/// A picture or video out of the photo library, copied where it stays until it's taken in: iOS
/// removes its own once this returns.
private nonisolated struct Copied: Transferable {
  let url: URL

  static var transferRepresentation: some TransferRepresentation {
    FileRepresentation(importedContentType: .movie) { try Copied($0) }
    FileRepresentation(importedContentType: .image) { try Copied($0) }
  }

  init(_ got: ReceivedTransferredFile) throws {
    url = try Given.keep(got.file)
  }
}

private struct PhotoCamera: UIViewControllerRepresentable {
  /// A JPEG; nil: nothing was taken.
  let done: (Data?) -> Void

  func makeCoordinator() -> Coordinator { Coordinator(done) }
  func makeUIViewController(context: Context) -> UIImagePickerController {
    let camera = UIImagePickerController()
    camera.sourceType = .camera
    camera.delegate = context.coordinator
    return camera
  }
  func updateUIViewController(_: UIImagePickerController, context: Context) {}

  final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    let done: (Data?) -> Void
    init(_ done: @escaping (Data?) -> Void) { self.done = done }

    func imagePickerController(
      _: UIImagePickerController,
      didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
      done((info[.originalImage] as? UIImage)?.jpegData(compressionQuality: 0.85))
    }
    func imagePickerControllerDidCancel(_: UIImagePickerController) { done(nil) }
  }
}

private struct Scanner: UIViewControllerRepresentable {
  /// A PDF with a page for each; nil: nothing was scanned.
  let done: (Data?) -> Void

  func makeCoordinator() -> Coordinator { Coordinator(done) }
  func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
    let scanner = VNDocumentCameraViewController()
    scanner.delegate = context.coordinator
    return scanner
  }
  func updateUIViewController(_: VNDocumentCameraViewController, context: Context) {}

  final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
    let done: (Data?) -> Void
    init(_ done: @escaping (Data?) -> Void) { self.done = done }

    func documentCameraViewController(
      _: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan
    ) {
      let pdf = PDFDocument()
      for at in 0..<scan.pageCount {
        if let page = PDFPage(image: scan.imageOfPage(at: at)) { pdf.insert(page, at: pdf.pageCount) }
      }
      done(pdf.pageCount == 0 ? nil : pdf.dataRepresentation())
    }
    func documentCameraViewControllerDidCancel(_: VNDocumentCameraViewController) { done(nil) }
    func documentCameraViewController(
      _: VNDocumentCameraViewController, didFailWithError _: any Error
    ) { done(nil) }
  }
}
