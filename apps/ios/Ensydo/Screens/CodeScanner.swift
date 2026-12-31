import AVFoundation
import SwiftUI
import VisionKit

/// The camera, looking for a QR code: the first it reads ends it.
// @feature:account.unlock-other-device
struct CodeScanner: View {
  enum End: Equatable { case read(String), failed }

  /// Whether this device can: not the simulator.
  static var possible: Bool { DataScannerViewController.isSupported }

  /// Whether the user lets the app use the camera; iOS asks the first time.
  static func allowed() async -> Bool {
    await AVCaptureDevice.requestAccess(for: .video) && DataScannerViewController.isAvailable
  }

  let close: () -> Void
  let done: (End) -> Void
  /// The camera starts once it's on screen.
  @State private var on = false

  var body: some View {
    Camera(on: on, done: done)
      .ignoresSafeArea()
      .onAppear { on = true }
      .overlay(alignment: .bottom) {
        FormButton("Cancel", action: close).padding(.horizontal, 16).padding(.bottom, 16)
          .frame(maxWidth: 480)
      }
      .accessibilityAction(.escape, close)
  }

  private struct Camera: UIViewControllerRepresentable {
    let on: Bool
    let done: (End) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(done) }

    func makeUIViewController(context: Context) -> DataScannerViewController {
      let scanner = DataScannerViewController(
        recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
      scanner.delegate = context.coordinator
      return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {
      guard on, !scanner.isScanning, !context.coordinator.ended else { return }
      do { try scanner.startScanning() } catch {
        let coordinator = context.coordinator
        // Not while the view is being updated.
        Task { coordinator.end(.failed) }
      }
    }

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator _: Coordinator) {
      scanner.stopScanning()
    }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
      private let done: (End) -> Void
      private(set) var ended = false
      init(_ done: @escaping (End) -> Void) { self.done = done }

      /// Only once: a code stays in the picture.
      func end(_ how: End) {
        guard !ended else { return }
        ended = true
        done(how)
      }

      func dataScanner(
        _: DataScannerViewController, didAdd added: [RecognizedItem], allItems _: [RecognizedItem]
      ) {
        for case .barcode(let code) in added {
          if let text = code.payloadStringValue { return end(.read(text)) }
        }
      }

      func dataScanner(
        _: DataScannerViewController,
        becameUnavailableWithError _: DataScannerViewController.ScanningUnavailable
      ) { end(.failed) }
    }
  }
}
