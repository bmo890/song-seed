import AVFoundation
import UIKit

private let pitchShiftTickInterval: TimeInterval = 0.1

final class SongNookPitchShiftPracticeEngine {
  private let onStateChange: ([String: Any]) -> Void
  private let onPlaybackEnded: ([String: Any]) -> Void
  private let onError: (String) -> Void

  private let engine = AVAudioEngine()
  private let playerNode = AVAudioPlayerNode()
  private let timePitchNode = AVAudioUnitTimePitch()
  // The take's sound (Sound room, 2026-10-14): level on the EQ's global gain, the
  // tone keys as its bands, and a limiter after the lift so +12 dB never clips.
  private let eqNode = SongNookToneEQ.makeNode()
  private let evenNode = SongNookToneEQ.makeEvenNode()
  private let limiterNode = SongNookToneEQ.makeLimiterNode()
  // The play-along click (PlayAlongClick.swift): its own player beside the song's, on
  // one submix ahead of time-pitch, so the two are pulled frame for frame.
  private let clickPlayer = AVAudioPlayerNode()
  private let streamMix = AVAudioMixerNode()
  private let clickLock = NSLock()
  private var clickPlan: PlayAlongClickPlan?
  private var clickTrack: PlayAlongClickTrack?
  private var clickSession = UUID()
  private var clickFormat: AVAudioFormat?
  private var lastClickAnchorMs: Double = 0
  private var clicksQueuedBefore = 0
  private let hapticPlanner = PlayAlongHapticPlanner()
  private let hapticQueue = DispatchQueue(label: "app.songnook.pitchshift.haptics", qos: .userInteractive)
  private var hapticTimer: DispatchSourceTimer?
  private var hapticsSent = 0

  private var audioFile: AVAudioFile?
  private var sourceUri: String?
  private var currentPlaybackRate: Double = 1.0
  private var currentPitchShiftSemitones: Int = 0
  private var currentGainDb: Double = 0
  private var currentTonePreset: String = "neutral"
  private var pausedPositionMs: Double = 0
  private var isPlaying = false
  private var didJustFinish = false
  /// The last pause came from the system (lock screen, headset, a call, headphones
  /// gone), not the app: the only pause a system play may undo.
  private var pausedBySystem = false
  private var pausedByInterruption = false
  private var playbackSessionId = UUID()
  private var tickTimer: DispatchSourceTimer?
  // Where the song was at the last report. A stopped engine (a call, a lost route)
  // has no render time to read, and the position it falls back to is where this
  // stretch of playing began.
  private var lastKnownPositionMs: Double = 0
  private var systemObservers: [NSObjectProtocol] = []

  init(
    onStateChange: @escaping ([String: Any]) -> Void,
    onPlaybackEnded: @escaping ([String: Any]) -> Void,
    onError: @escaping (String) -> Void
  ) {
    self.onStateChange = onStateChange
    self.onPlaybackEnded = onPlaybackEnded
    self.onError = onError

    engine.attach(playerNode)
    engine.attach(clickPlayer)
    engine.attach(streamMix)
    engine.attach(timePitchNode)
    engine.attach(eqNode)
    engine.attach(evenNode)
    engine.attach(limiterNode)
    engine.connect(playerNode, to: streamMix, fromBus: 0, toBus: 0, format: nil)
    engine.connect(streamMix, to: timePitchNode, format: nil)
    engine.connect(timePitchNode, to: eqNode, format: nil)
    engine.connect(eqNode, to: evenNode, format: nil)
    engine.connect(evenNode, to: limiterNode, format: nil)
    engine.connect(limiterNode, to: engine.mainMixerNode, format: nil)
    timePitchNode.overlap = SongNookTimePitch.overlap
    applyTimePitchSettings()
    applySoundSettings()
    observeSystemAudioEvents()
  }

  /// The system stops this engine without telling the app's players: a phone call
  /// or Siri, headphones that go away, a pause from the lock screen or a headset
  /// (those act on the muted twin, which holds the Now Playing card). Each is a
  /// pause here too, at the place the song had reached (2026-12-18).
  private func observeSystemAudioEvents() {
    let center = NotificationCenter.default
    let session = AVAudioSession.sharedInstance()
    systemObservers.append(center.addObserver(
      forName: AVAudioSession.interruptionNotification, object: session, queue: .main
    ) { [weak self] note in
      guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
            let type = AVAudioSession.InterruptionType(rawValue: raw) else { return }
      if type == .began {
        self?.pauseFromSystem(interruption: true)
        return
      }
      // The call is over and the system says to carry on: the standard player
      // resumes itself (expo-audio), and the sound comes back with it. A beat
      // later, so the session is active again first.
      let optionsRaw = note.userInfo?[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
      guard AVAudioSession.InterruptionOptions(rawValue: optionsRaw).contains(.shouldResume) else {
        self?.pausedByInterruption = false
        return
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
        guard let self, self.pausedByInterruption else { return }
        self.playFromSystem()
      }
    })
    systemObservers.append(center.addObserver(
      forName: AVAudioSession.routeChangeNotification, object: session, queue: .main
    ) { [weak self] note in
      guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
            AVAudioSession.RouteChangeReason(rawValue: raw) == .oldDeviceUnavailable else { return }
      self?.pauseFromSystem()
    })
    // Posted by the expo-audio patch (MediaController) when a remote command pauses.
    systemObservers.append(center.addObserver(
      forName: Notification.Name("SongNookSystemPause"), object: nil, queue: .main
    ) { [weak self] _ in
      self?.pauseFromSystem()
    })
    // And the other half: a play from the lock screen or a headset resumes what
    // a system pause stopped. An engine the app paused stays with JS.
    systemObservers.append(center.addObserver(
      forName: Notification.Name("SongNookSystemPlay"), object: nil, queue: .main
    ) { [weak self] _ in
      self?.playFromSystem()
    })
    // A new route (headphones connected mid-song) reconfigures the engine, which
    // stops it. If the song is still meant to play once the route has settled,
    // carry on from where it was; a lost route has paused it by then.
    systemObservers.append(center.addObserver(
      forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main
    ) { [weak self] _ in
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
        guard let self, self.isPlaying, !self.engine.isRunning else { return }
        self.pausedPositionMs = self.lastKnownPositionMs
        do {
          try self.playInternal()
        } catch {
          self.pauseFromSystem()
        }
      }
    })
  }

  private func playFromSystem() {
    guard pausedBySystem, !isPlaying, audioFile != nil else { return }
    pausedBySystem = false
    pausedByInterruption = false
    do {
      try playInternal()
      var state = getState()
      state["playWhenReady"] = true
      onStateChange(state)
    } catch {
      // The session was not ready; JS relays the play as it always has.
    }
  }

  private func pauseFromSystem(interruption: Bool = false) {
    guard isPlaying else { return }
    pausedBySystem = true
    pausedByInterruption = interruption
    let position = engine.isRunning ? computedCurrentPositionMs() : lastKnownPositionMs
    playbackSessionId = UUID()
    stopClick()
    playerNode.stop()
    isPlaying = false
    stopTimer()
    pausedPositionMs = position
    // playWhenReady: the pause is asked for, not a load; JS believes it at once.
    var state = getState()
    state["playWhenReady"] = false
    onStateChange(state)
  }

  deinit {
    systemObservers.forEach { NotificationCenter.default.removeObserver($0) }
    tickTimer?.cancel()
    hapticTimer?.cancel()
    clickPlayer.stop()
    playerNode.stop()
    engine.stop()
  }

  func getCapabilities() -> [String: Any] {
    [
      "isAvailable": true,
      "supportsPracticePlayback": true,
      "supportsEditorPreview": true,
      "supportsOfflineRender": true,
      "minSemitones": -12,
      "maxSemitones": 12,
      "supportsPlayAlongClick": true,
      "supportsPlayAlongHaptic": true
    ]
  }

  func getState() -> [String: Any] {
    [
      "isAvailable": true,
      "isLoaded": audioFile != nil && sourceUri != nil,
      "isPlaying": isPlaying,
      "didJustFinish": didJustFinish,
      "currentTimeMs": Int(computedCurrentPositionMs().rounded()),
      "durationMs": durationMs(),
      "playbackRate": currentPlaybackRate,
      "pitchShiftSemitones": currentPitchShiftSemitones,
      "soundGainDb": currentGainDb,
      "soundTonePreset": currentTonePreset,
      "sourceUri": sourceUri as Any,
      "playAlongClick": clickState()
    ]
  }

  func loadForPractice(_ request: [String: Any]) throws -> [String: Any] {
    guard let uriString = request["sourceUri"] as? String else {
      throw NSError(
        domain: "SongNookPitchShift",
        code: 1,
        userInfo: [NSLocalizedDescriptionKey: "Pitch shift practice playback requires sourceUri."]
      )
    }

    pausedBySystem = false
    pausedByInterruption = false
    let startPositionMs = (request["startPositionMs"] as? Double)
      ?? Double((request["startPositionMs"] as? Int) ?? 0)
    let autoplay = request["autoplay"] as? Bool ?? false
    let playbackRate = (request["playbackRate"] as? Double)
      ?? Double((request["playbackRate"] as? Int) ?? 1)
    let semitones = (request["pitchShiftSemitones"] as? Int)
      ?? Int((request["pitchShiftSemitones"] as? Double) ?? 0)
    let gainDb = (request["gainDb"] as? Double) ?? Double((request["gainDb"] as? Int) ?? 0)
    let tonePreset = (request["tonePreset"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

    let url = URL(string: uriString) ?? URL(fileURLWithPath: uriString)
    let file = try AVAudioFile(forReading: url)

    stopTimer()
    playbackSessionId = UUID()
    stopClick()
    playerNode.stop()
    connectStreams(for: file)
    audioFile = file
    sourceUri = uriString
    currentPlaybackRate = max(0.5, min(2.0, playbackRate))
    currentPitchShiftSemitones = max(-12, min(12, semitones))
    currentGainDb = clampGainDb(gainDb)
    currentTonePreset = tonePreset.isEmpty ? "neutral" : tonePreset
    pausedPositionMs = max(0, startPositionMs)
    didJustFinish = false
    isPlaying = false
    applyTimePitchSettings()
    applySoundSettings()
    try ensureEngineRunning()

    if autoplay {
      try playInternal()
    } else {
      onStateChange(getState())
    }

    return getState()
  }

  func play() throws -> [String: Any] {
    pausedBySystem = false
    pausedByInterruption = false
    let duration = Double(durationMs())
    if didJustFinish || (duration > 0 && pausedPositionMs >= max(0, duration - 50)) {
      pausedPositionMs = 0
    }
    try playInternal()
    return getState()
  }

  func pause() -> [String: Any] {
    pausedBySystem = false
    pausedByInterruption = false
    pausedPositionMs = computedCurrentPositionMs()
    // Stopping the node also runs the segment's completion handler; a new
    // session id makes it stale, so a pause is never reported as the end.
    playbackSessionId = UUID()
    stopClick()
    playerNode.stop()
    isPlaying = false
    stopTimer()
    onStateChange(getState())
    return getState()
  }

  func stop() -> [String: Any] {
    pausedBySystem = false
    pausedByInterruption = false
    pausedPositionMs = 0
    didJustFinish = false
    playbackSessionId = UUID()
    stopClick()
    playerNode.stop()
    isPlaying = false
    stopTimer()
    onStateChange(getState())
    return getState()
  }

  func unload() -> [String: Any] {
    pausedBySystem = false
    pausedByInterruption = false
    stopTimer()
    playbackSessionId = UUID()
    stopClick()
    playerNode.stop()
    engine.stop()
    audioFile = nil
    sourceUri = nil
    pausedPositionMs = 0
    currentPlaybackRate = 1.0
    currentPitchShiftSemitones = 0
    currentGainDb = 0
    currentTonePreset = "neutral"
    isPlaying = false
    didJustFinish = false
    applyTimePitchSettings()
    applySoundSettings()
    return getState()
  }

  func seekTo(_ positionMs: Double) throws -> [String: Any] {
    pausedPositionMs = max(0, min(positionMs, Double(durationMs())))
    didJustFinish = false

    if isPlaying {
      try playInternal()
    } else {
      onStateChange(getState())
    }

    return getState()
  }

  func setPlaybackRate(_ rate: Double) -> [String: Any] {
    currentPlaybackRate = max(0.5, min(2.0, rate))
    didJustFinish = false
    applyTimePitchSettings()
    onStateChange(getState())
    return getState()
  }

  func setPitchShiftSemitones(_ semitones: Int) -> [String: Any] {
    currentPitchShiftSemitones = max(-12, min(12, semitones))
    didJustFinish = false
    applyTimePitchSettings()
    onStateChange(getState())
    return getState()
  }

  /// Level and tone on the running transport. The nodes take new parameters live,
  /// so a key press or a knob release is heard without a gap.
  func setSound(_ request: [String: Any]) -> [String: Any] {
    if let gain = (request["gainDb"] as? Double) ?? (request["gainDb"] as? Int).map(Double.init) {
      currentGainDb = clampGainDb(gain)
    }
    if let preset = (request["tonePreset"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) {
      currentTonePreset = preset.isEmpty ? "neutral" : preset
    }
    applySoundSettings()
    onStateChange(getState())
    return getState()
  }

  /// The take's grid for the play-along click, or nil for none. A new grid or voice
  /// while playing restarts the song and click together; a volume or buzz change is live.
  func setPlayAlongClick(_ request: [String: Any]?) -> [String: Any] {
    let next = request.flatMap { PlayAlongClickPlan.from($0) }
    clickLock.lock()
    let previous = clickPlan
    clickPlan = next
    clickLock.unlock()
    clickPlayer.volume = Float(next?.volume ?? 0)
    let sameSound = next == nil ? previous == nil : next!.soundsLike(previous)
    if isPlaying && !sameSound {
      pausedPositionMs = computedCurrentPositionMs()
      try? playInternal()
    }
    return getState()
  }

  private func soundingClickPlan() -> PlayAlongClickPlan? {
    clickLock.lock()
    defer { clickLock.unlock() }
    guard let plan = clickPlan, plan.sourceUri == nil || plan.sourceUri == sourceUri else { return nil }
    return plan
  }

  private func clickState() -> [String: Any] {
    clickLock.lock()
    defer { clickLock.unlock() }
    return [
      "planned": clickPlan != nil,
      "anchorMs": lastClickAnchorMs,
      "clicks": clicksQueuedBefore + (clickTrack?.clicksQueued ?? 0),
      "buzzes": hapticsSent
    ]
  }

  /// Both players in the file's own frames, so their timelines are one.
  private func connectStreams(for file: AVAudioFile) {
    let songFormat = file.processingFormat
    guard let format = AVAudioFormat(standardFormatWithSampleRate: songFormat.sampleRate, channels: 1) else { return }
    if clickFormat?.sampleRate == format.sampleRate, playerNode.outputFormat(forBus: 0) == songFormat {
      return
    }
    let wasRunning = engine.isRunning
    if wasRunning { engine.stop() }
    engine.disconnectNodeOutput(playerNode)
    engine.disconnectNodeOutput(clickPlayer)
    engine.connect(playerNode, to: streamMix, fromBus: 0, toBus: 0, format: songFormat)
    // A stereo song loses nothing in the mixer; it gives back the EQ's mono make-up.
    playerNode.volume = songFormat.channelCount >= 2
      ? Float(pow(10, -SongNookToneEQ.monoMixerMakeupDb / 20))
      : 1
    engine.connect(clickPlayer, to: streamMix, fromBus: 0, toBus: 1, format: format)
    clickFormat = format
    if wasRunning { try? engine.start() }
  }

  /// Queue the click track from `fromMs`; true when there is one to play.
  private func prepareClick(fromMs: Double) -> Bool {
    clickPlayer.stop()
    guard let plan = soundingClickPlan(), let format = clickFormat else {
      clickLock.lock()
      clickTrack = nil
      clickLock.unlock()
      return false
    }
    let session = UUID()
    clickLock.lock()
    clicksQueuedBefore += clickTrack?.clicksQueued ?? 0
    clickSession = session
    clickTrack = PlayAlongClickTrack(plan: plan, format: format, fromMs: fromMs)
    lastClickAnchorMs = fromMs
    clickLock.unlock()
    for _ in 0..<4 { queueClickBuffer(session: session) }
    return true
  }

  /// A quarter second of click track; each one played queues the next.
  private func queueClickBuffer(session: UUID) {
    clickLock.lock()
    guard clickSession == session, let track = clickTrack, let format = clickFormat else {
      clickLock.unlock()
      return
    }
    let buffer = track.nextBuffer(
      frames: Int(format.sampleRate / 4),
      speed: currentPlaybackRate,
      semitones: currentPitchShiftSemitones,
      gainDb: currentGainDb
    )
    clickLock.unlock()
    guard let buffer else { return }
    clickPlayer.scheduleBuffer(buffer, at: nil, options: [], completionCallbackType: .dataConsumed) { [weak self] _ in
      self?.queueClickBuffer(session: session)
    }
  }

  private func stopClick() {
    clickLock.lock()
    clickSession = UUID()
    clickLock.unlock()
    clickPlayer.stop()
    stopHaptics()
  }

  // ---- The play-along tap: sent from the song's own position (PlayAlongHapticPlanner).

  private func startHaptics() {
    stopHaptics()
    guard soundingClickPlan()?.hapticStrength != nil else { return }
    let timer = DispatchSource.makeTimerSource(queue: hapticQueue)
    timer.schedule(deadline: .now(), repeating: .milliseconds(15), leeway: .milliseconds(2))
    timer.setEventHandler { [weak self] in self?.planHaptics() }
    hapticTimer = timer
    timer.resume()
  }

  private func stopHaptics() {
    hapticTimer?.cancel()
    hapticTimer = nil
    hapticQueue.async { [hapticPlanner] in hapticPlanner.reset() }
  }

  private func planHaptics() {
    guard isPlaying, let plan = soundingClickPlan(), let strength = plan.hapticStrength,
          let nodeTime = playerNode.lastRenderTime, nodeTime.isHostTimeValid,
          let playerTime = playerNode.playerTime(forNodeTime: nodeTime), playerTime.sampleRate > 0 else {
      hapticPlanner.reset()
      return
    }
    let speed = currentPlaybackRate
    let renderedMs = pausedPositionMs + Double(playerTime.sampleTime) / playerTime.sampleRate * 1000
    let session = AVAudioSession.sharedInstance()
    // From the player's last render to the ear: time-pitch, the limiter, the route.
    let pathSec = timePitchNode.latency + evenNode.latency + limiterNode.latency + session.outputLatency + session.ioBufferDuration
    let sinceRenderSec = AVAudioTime.seconds(forHostTime: mach_absolute_time()) - AVAudioTime.seconds(forHostTime: nodeTime.hostTime)
    let heardMs = renderedMs + (sinceRenderSec - pathSec) * 1000 * speed
    for inMs in hapticPlanner.due(heardMs: heardMs, speed: speed, plan: plan) {
      DispatchQueue.main.asyncAfter(deadline: .now() + inMs / 1000) { [weak self] in
        guard let self, self.isPlaying else { return }
        let style: UIImpactFeedbackGenerator.FeedbackStyle = strength >= 0.75 ? .heavy : strength >= 0.4 ? .medium : .light
        UIImpactFeedbackGenerator(style: style).impactOccurred(intensity: CGFloat(0.5 + strength * 0.5))
        self.hapticsSent += 1
      }
    }
  }

  private func applyTimePitchSettings() {
    timePitchNode.rate = Float(currentPlaybackRate)
    timePitchNode.pitch = Float(currentPitchShiftSemitones * 100)
  }

  private func applySoundSettings() {
    SongNookToneEQ.configure(eqNode, tonePreset: currentTonePreset)
    SongNookToneEQ.configureEven(evenNode, tonePreset: currentTonePreset)
    // The song and the click both reach the EQ through the stream mixer, which takes
    // 3 dB off a mono source (SongNookToneEQ.monoMixerMakeupDb). The click is mono, so
    // the make-up is always on here; a stereo song is turned down by the same amount at
    // its player (connectStreams), so every source leaves this chain at its own level.
    eqNode.globalGain = Float(currentGainDb + SongNookToneEQ.monoMixerMakeupDb)
  }

  private func clampGainDb(_ value: Double) -> Double {
    return max(-24, min(12, value))
  }

  private func ensureEngineRunning() throws {
    if engine.isRunning {
      return
    }

    do {
      try engine.start()
    } catch {
      onError(error.localizedDescription)
      throw error
    }
  }

  private func playInternal() throws {
    guard audioFile != nil else {
      return
    }

    try ensureEngineRunning()
    didJustFinish = false
    playbackSessionId = UUID()
    stopClick()
    scheduleFromCurrentPosition(sessionId: playbackSessionId)
    // Song and click start on one frame of the submix's timeline, so it pulls them in
    // step. Not one host time: upstream of time-pitch that timeline runs at the speed,
    // and a host time converted at the nominal rate put a slowed click ~3 ms apart.
    let clicking = prepareClick(fromMs: pausedPositionMs)
    let startAt: AVAudioTime
    if let rendered = playerNode.lastRenderTime, rendered.isSampleTimeValid {
      startAt = AVAudioTime(
        sampleTime: rendered.sampleTime + AVAudioFramePosition(rendered.sampleRate * 0.03),
        atRate: rendered.sampleRate
      )
    } else {
      startAt = AVAudioTime(hostTime: mach_absolute_time() + AVAudioTime.hostTime(forSeconds: 0.03))
    }
    playerNode.play(at: startAt)
    if clicking { clickPlayer.play(at: startAt) }
    isPlaying = true
    lastKnownPositionMs = pausedPositionMs
    startTimer()
    startHaptics()
    #if DEBUG
    if clicking {
      // Evidence for the one-clock claim: half a second in, both players must be on
      // the same frame of their timelines.
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
        guard let self, let nodeTime = self.playerNode.lastRenderTime,
              let song = self.playerNode.playerTime(forNodeTime: nodeTime),
              let click = self.clickPlayer.playerTime(forNodeTime: nodeTime) else { return }
        NSLog("[PlayAlongClick] song=%lld click=%lld rate=%.3f from=%.1fms",
              song.sampleTime, click.sampleTime, self.currentPlaybackRate, self.lastClickAnchorMs)
      }
    }
    #endif
    onStateChange(getState())
  }

  private func scheduleFromCurrentPosition(sessionId: UUID) {
    guard let file = audioFile else {
      return
    }

    playerNode.stop()

    let sampleRate = file.processingFormat.sampleRate
    let totalFrames = file.length
    let startFrame = AVAudioFramePosition((pausedPositionMs / 1000.0) * sampleRate)
    let safeStartFrame = max(0, min(startFrame, totalFrames))
    let remainingFrames = max(0, totalFrames - safeStartFrame)

    if remainingFrames <= 0 {
      pausedPositionMs = Double(durationMs())
      isPlaying = false
      stopTimer()
      onStateChange(getState())
      return
    }

    playerNode.scheduleSegment(
      file,
      startingFrame: safeStartFrame,
      frameCount: AVAudioFrameCount(remainingFrames),
      at: nil
    ) { [weak self] in
      DispatchQueue.main.async {
        guard let self, self.playbackSessionId == sessionId else {
          return
        }
        self.pausedPositionMs = Double(self.durationMs())
        self.isPlaying = false
        self.stopClick()
        self.didJustFinish = true
        self.stopTimer()
        let state = self.getState()
        self.onPlaybackEnded(state)
        self.onStateChange(state)
      }
    }
  }

  private func computedCurrentPositionMs() -> Double {
    guard
      let file = audioFile,
      isPlaying,
      let nodeTime = playerNode.lastRenderTime,
      let playerTime = playerNode.playerTime(forNodeTime: nodeTime)
    else {
      return pausedPositionMs
    }

    let sampleRate = file.processingFormat.sampleRate
    let renderedMs = (Double(playerTime.sampleTime) / sampleRate) * 1000.0
    return max(0, min(pausedPositionMs + renderedMs, Double(durationMs())))
  }

  private func durationMs() -> Int {
    guard let file = audioFile else {
      return 0
    }
    let durationSeconds = Double(file.length) / file.processingFormat.sampleRate
    return Int((durationSeconds * 1000.0).rounded())
  }

  /// The position report, ten times a second while playing. A dispatch timer on the main
  /// queue (2026-11-23): this is called from the module's background queue, where a
  /// `Timer.scheduledTimer` joins that thread's run loop (which never runs) and the main
  /// run loop then refuses it, so it never fired. The engine reported its position once
  /// at play and went silent; the muted twin was pulled back to that stale position every
  /// two seconds (a playhead stuck at 00:00 on a take started with a sound or pitch
  /// change), and the editor's pitch preview had no moving clock at all.
  private func startTimer() {
    stopTimer()
    let timer = DispatchSource.makeTimerSource(queue: .main)
    timer.schedule(
      deadline: .now() + pitchShiftTickInterval,
      repeating: pitchShiftTickInterval,
      leeway: .milliseconds(10)
    )
    timer.setEventHandler { [weak self] in
      guard let self, self.isPlaying else {
        return
      }
      if self.engine.isRunning { self.lastKnownPositionMs = self.computedCurrentPositionMs() }
      self.onStateChange(self.getState())
    }
    tickTimer = timer
    timer.resume()
  }

  private func stopTimer() {
    tickTimer?.cancel()
    tickTimer = nil
  }
}
