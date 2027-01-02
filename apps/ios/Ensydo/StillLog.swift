#if targetEnvironment(simulator) && arch(arm64)
  import Darwin
  import QuartzCore
  import Synchronization

  /// With `-touches YES`, for the tests and in the simulator only: each time the main thread stood still,
  /// from when to when, how much it computed meanwhile and what it was at, in
  /// `/tmp/ensydo-still.json`. A hold that came to nothing says so what the app was waiting for. Names
  /// of functions only, nothing of what's shown. scripts/still.py reads it.
  ///
  /// Beside it, in `/tmp/ensydo-free.json`, the stretches in which the main thread was seen to go on
  /// all the time, which also prove that somebody watched. EnsydoUITests/Touches.swift reads those.
  nonisolated enum StillLog {
    private struct Written: Encodable {
      struct Look: Encodable {
        let at: Double
        let stack: [String]
      }
      let from: Double
      let to: Double
      /// Seconds of the processor the main thread had between the two.
      let computed: Double
      /// The longest the watcher itself had to wait: the machine gave the app nothing.
      let starved: Double
      let looks: [Look]
    }

    private struct Free: Encodable {
      let from: Double
      var to: Double
    }

    private static let beat = Atomic<UInt64>(0)
    private static let started = Atomic<Bool>(false)
    private static let idler = Atomic<UInt32>(0)
    private static let deep = 90
    /// A standstill begins after this, and is looked at as often, in millionths of a second.
    private static let still: UInt64 = 120_000
    private static let often: UInt64 = 50_000
    /// A stretch of going on ends at a gap of this. Shorter than `still`, which stays as it is for
    /// what reads the standstills: between two beats seen there are 0.04 s at most on a free Mac.
    private static let gap: UInt64 = 80_000

    private static func now() -> UInt64 { UInt64(CACurrentMediaTime() * 1_000_000) }

    @MainActor static func hear() {
      guard UserDefaults.standard.bool(forKey: "touches") else { return }
      guard !started.exchange(true, ordering: .relaxed) else { return }
      let main = mach_thread_self()
      beat.store(now(), ordering: .relaxed)
      let timer = Timer(timeInterval: 0.02, repeats: true) { _ in
        beat.store(now(), ordering: .relaxed)
      }
      RunLoop.main.add(timer, forMode: .common)
      let watcher = Thread { watch(main) }
      watcher.qualityOfService = .userInteractive
      watcher.start()
    }

    private static func computed(_ thread: thread_act_t) -> Double {
      var info = thread_basic_info()
      var count = mach_msg_type_number_t(
        MemoryLayout<thread_basic_info>.size / MemoryLayout<natural_t>.size)
      let said = withUnsafeMutablePointer(to: &info) {
        $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
          thread_info(thread, thread_flavor_t(THREAD_BASIC_INFO), $0, &count)
        }
      }
      guard said == KERN_SUCCESS else { return -1 }
      return Double(info.user_time.seconds + info.system_time.seconds)
        + Double(info.user_time.microseconds + info.system_time.microseconds) / 1_000_000
    }

    /// Nothing between the two may take memory: the main thread could hold the lock for it.
    private static func stack(
      of thread: thread_act_t, into frames: UnsafeMutablePointer<UInt>,
      _ pair: UnsafeMutablePointer<UInt>, _ state: UnsafeMutablePointer<arm_thread_state64_t>
    ) -> Int {
      var words = mach_msg_type_number_t(
        MemoryLayout<arm_thread_state64_t>.size / MemoryLayout<natural_t>.size)
      let task = task_self_trap()
      let most = deep
      var found = 0
      guard thread_suspend(thread) == KERN_SUCCESS else { return 0 }
      let said = state.withMemoryRebound(to: natural_t.self, capacity: Int(words)) {
        thread_get_state(thread, 6, $0, &words)
      }
      if said == KERN_SUCCESS {
        frames[0] = UInt(state.pointee.__pc)
        frames[1] = UInt(state.pointee.__lr)
        found = 2
        var at = UInt(state.pointee.__fp)
        while found < most, at != 0, at & 7 == 0 {
          var got: vm_size_t = 0
          guard
            vm_read_overwrite(
              task, vm_address_t(at), 16, vm_address_t(bitPattern: Int(bitPattern: pair)), &got)
              == KERN_SUCCESS
          else { break }
          frames[found] = pair[1]
          found += 1
          guard pair[0] > at else { break }
          at = pair[0]
        }
      }
      thread_resume(thread)
      return found
    }

    private static func watch(_ main: thread_act_t) {
      let frames = UnsafeMutablePointer<UInt>.allocate(capacity: deep)
      let pair = UnsafeMutablePointer<UInt>.allocate(capacity: 2)
      let state = UnsafeMutablePointer<arm_thread_state64_t>.allocate(capacity: 1)
      // Once on a thread that only waits: Swift may take a lock the first time it makes a type, and
      // the main thread, stopped while it holds that one, would never go on.
      Thread {
        idler.store(mach_thread_self(), ordering: .relaxed)
        usleep(1_000_000)
      }.start()
      while idler.load(ordering: .relaxed) == 0 { usleep(1_000) }
      usleep(10_000)
      _ = stack(of: idler.load(ordering: .relaxed), into: frames, pair, state)
      var all: [Written] = []
      var names: [UInt: String] = [:]
      var looks: [(Double, [UInt])] = []
      var looked: UInt64 = 0
      var since: UInt64?
      var before = 0.0
      var atBeat = (computed(main), now())
      var starved = 0.0
      var last = now()
      var free: [Free] = []
      var seen: UInt64 = 0
      var told: UInt64 = 0
      while true {
        usleep(15_000)
        let now = Self.now()
        let waited = Double(now &- last) / 1_000_000 - 0.015
        last = now
        let beaten = beat.load(ordering: .relaxed)
        if beaten != seen {
          // Watched too seldom, it's a gap as well: what nobody saw doesn't count as going on.
          if free.isEmpty || beaten - seen >= gap {
            free.append(Free(from: Double(beaten) / 1_000_000, to: Double(beaten) / 1_000_000))
            if free.count > 60 { free.removeFirst() }
          } else {
            free[free.count - 1].to = Double(beaten) / 1_000_000
          }
          seen = beaten
          if now - told > 500_000 {
            told = now
            try? JSONEncoder().encode(free).write(
              to: URL(filePath: "/tmp/ensydo-free.json"), options: .atomic)
          }
        }
        if now > beaten, now - beaten > still {
          if since != beaten {
            since = beaten
            before = atBeat.0
            looks = []
            starved = 0
          }
          starved = max(starved, waited)
          if looks.count < 60, now - looked >= often {
            looked = now
            let found = stack(of: main, into: frames, pair, state)
            looks.append((Double(now) / 1_000_000, (0..<found).map { frames[$0] & 0x7fff_ffff_ffff }))
          }
          continue
        }
        if let from = since {
          let written = looks.map { look in
            Written.Look(
              at: look.0,
              stack: look.1.map { address in
                if let name = names[address] { return name }
                let name = Self.name(address)
                names[address] = name
                return name
              })
          }
          all.append(
            Written(
              from: Double(from) / 1_000_000, to: Double(beaten) / 1_000_000,
              computed: computed(main) - before, starved: starved, looks: written))
          since = nil
          looks = []
          // The ten longest stay, however long ago they were; of the others the last thirty.
          if all.count > 40 {
            let longest = all.indices.sorted { all[$0].to - all[$0].from > all[$1].to - all[$1].from }
              .prefix(10)
            if let oldest = all.indices.first(where: { !longest.contains($0) }) {
              all.remove(at: oldest)
            }
          }
          try? JSONEncoder().encode(all).write(
            to: URL(filePath: "/tmp/ensydo-still.json"), options: .atomic)
        }
        atBeat = (computed(main), now)
      }
    }

    private static func name(_ address: UInt) -> String {
      var info = Dl_info()
      guard dladdr(UnsafeRawPointer(bitPattern: address), &info) != 0 else { return "?" }
      let file = info.dli_fname.map { String(cString: $0).split(separator: "/").last ?? "?" } ?? "?"
      let name = info.dli_sname.map { String(cString: $0) } ?? "?"
      return "\(file) \(name)"
    }
  }
#else
  enum StillLog { static func hear() {} }
#endif
