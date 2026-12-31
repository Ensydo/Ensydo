// swift-tools-version: 6.0
import Foundation
import PackageDescription

// The core in Swift, below the app: the generated bindings (EnsydoCore) and the driver loop with
// the screens' models (EnsydoKit). No UIKit or SwiftUI here, so `swift test` runs on Linux as well,
// against the real core (scripts/core.sh host).
#if os(Linux)
  let core: [Target] = [
    .systemLibrary(name: "ensydo_core_uniffiFFI")
  ]
  let crates = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().appendingPathComponent("../../../crates/target/debug")
    .standardizedFileURL.path
  let link: [LinkerSetting] = [
    .unsafeFlags(["\(crates)/libensydo_core_uniffi.a"]), .linkedLibrary("m"),
  ]
#else
  let core: [Target] = [
    .binaryTarget(
      name: "ensydo_core_uniffiFFI", path: "Frameworks/ensydo_core_uniffiFFI.xcframework")
  ]
  let link: [LinkerSetting] = []
#endif

let package = Package(
  name: "EnsydoKit",
  platforms: [.iOS(.v18), .macOS(.v15)],
  products: [
    .library(name: "EnsydoKit", targets: ["EnsydoKit"]),
    // All the share extension links: no core, no keys.
    .library(name: "EnsydoShares", targets: ["EnsydoShares"]),
    // All the widget links: no core.
    .library(name: "EnsydoGlance", targets: ["EnsydoGlance"]),
  ],
  targets: core + [
    .target(
      name: "EnsydoCore", dependencies: ["ensydo_core_uniffiFFI"],
      swiftSettings: [.swiftLanguageMode(.v5)], linkerSettings: link),
    .target(name: "EnsydoShares"),
    .target(name: "EnsydoGlance"),
    .target(name: "EnsydoKit", dependencies: ["EnsydoCore", "EnsydoShares", "EnsydoGlance"]),
    .testTarget(
      name: "EnsydoKitTests", dependencies: ["EnsydoKit", "EnsydoShares", "EnsydoGlance"]),
  ]
)
