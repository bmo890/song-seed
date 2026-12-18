export type NativeClickVoice = "click" | "wood";

export type NativeMetronomeConfig = {
  bpm: number;
  meterId: string;
  pulsesPerBar: number;
  denominator: number;
  accentPattern: number[];
  clickEnabled: boolean;
  /** Optional like the keys below: both engines' parsers keep the RUNNING config for
   *  absent keys, so a partial configure (e.g. a mid-take tempo change) never clobbers
   *  live params such as a volume the user adjusted during the take. */
  clickVolume?: number;
  /** Output latency (ms) of the active route. Delays only the visual beat so it lands with
   *  the audible click (e.g. Bluetooth lag). Omit / 0 = immediate, no compensation. */
  outputLatencyMs?: number;
  /** Native scheduled haptics (binaries with supportsScheduledCues): fired by the engine
   *  itself — no bridge at fire time — offset by hapticOffsetMs relative to the beat
   *  (signed: route latency − motor spin-up; negative fires EARLY). */
  hapticEnabled?: boolean;
  hapticStrength?: number;
  hapticOffsetMs?: number;
  /** Audio-only ornament: split every pulse into 1–4 equal parts and render the extra
   *  onsets as quiet weak-voice sub-clicks. Beat events, the grid anchor, count-in math
   *  and haptics are untouched. Structural (rebuilds the click). Default 1. Only honored
   *  on binaries with supportsClickStyle — older engines ignore the key. */
  subdivision?: number;
  /** Click timbre. Structural. Default "click". Only honored with supportsClickStyle. */
  clickVoice?: NativeClickVoice;
  /** A practice pattern (supportsStepPattern binaries): one weight per step, `subdivision`
   *  steps per pulse, 1–4 whole bars, 0 = a rest. Present replaces (an empty or ill-fitting
   *  list clears it); absent keeps the running one. Structural. */
  stepPattern?: number[];
};

/** One bar-anchored constant-tempo stretch handed to the map-mode engines. */
export type NativeTempoMapSegment = {
  /** 1-based bar at which this segment takes effect; first segment at bar 1. */
  atBar: number;
  bpm: number;
  meterId?: string;
  pulsesPerBar: number;
  denominator?: number;
  accentPattern: number[];
};

export type NativeAudioRouteInfo = {
  name: string;
  type: string;
  /** Bluetooth link profile when type is "bluetooth": "a2dp" (high-quality output-only),
   *  "hfp" (bidirectional phone-call profile — active when the device's mic is in use),
   *  or "le". Omitted on non-Bluetooth routes and on binaries that predate the field.
   *  HFP and A2DP have very different latencies, so calibrations must not be shared
   *  between them. */
  profile?: string;
};

/** OS-reported latency of the active audio route. Fields are omitted when the platform
 *  can't report them (Android reporting is OEM-variable) — callers must treat absence as
 *  "unknown", never as zero. */
export type NativeAudioRouteLatency = {
  /** Output (playback) latency in ms, including Bluetooth codec buffering where the OS knows it. */
  outputMs?: number;
  /** Input (capture) latency in ms. */
  inputMs?: number;
};

export type NativeMetronomeState = {
  /** Only on the state a system stop emits (a phone call began, headphones went away). */
  stoppedBySystem?: boolean;
  isAvailable: boolean;
  isRunning: boolean;
  isCountIn: boolean;
  bpm: number;
  meterId: string;
  pulsesPerBar: number;
  denominator: number;
  clickEnabled: boolean;
  clickVolume: number;
  beatIntervalMs: number;
  beatInBar: number;
  barNumber: number;
  absolutePulse: number;
  countInBarsRemaining: number;
  /** Present on binaries with supportsClickStyle. */
  subdivision?: number;
  clickVoice?: NativeClickVoice;
};

/** Snapshot of the running beat grid: everything derives from one anchor instead of a
 *  bridge-event stream. `anchorEpochMs` is the epoch time of pulse 0 (grid t=0); the time
 *  of pulse N is `anchorEpochMs + N * msPerPulse`. */
export type NativeGridAnchor = {
  isRunning: boolean;
  isCountIn?: boolean;
  anchorEpochMs?: number;
  msPerPulse?: number;
  pulsesPerBar?: number;
  countInPulsesRemaining?: number;
  absolutePulse?: number;
  /** Map runs: the grid pulse this run's pulse 0 is (a run joined part-way counts from
   *  it). Absent on older binaries. */
  runStartGridPulse?: number;
};

export type BeatEventPayload = {
  beatInBar: number;
  barNumber: number;
  absolutePulse: number;
  isDownbeat: boolean;
  accent: number;
  isCountIn: boolean;
  countInBarsRemaining: number;
  timestampMs: number;
};

export type CountInCompleteEventPayload = {
  timestampMs: number;
};

export type ErrorEventPayload = {
  message: string;
};

export type SongNookMetronomeModuleEvents = {
  onBeat: (params: BeatEventPayload) => void;
  onStateChange: (params: NativeMetronomeState) => void;
  onCountInComplete: (params: CountInCompleteEventPayload) => void;
  onError: (params: ErrorEventPayload) => void;
};
