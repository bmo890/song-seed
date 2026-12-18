package expo.modules.songnookmetronome

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlin.math.roundToInt

class SongNookMetronomeModule : Module() {
  private val engineHolder = lazy {
    SongNookMetronomeEngine(
      onBeat = { payload ->
        sendEvent("onBeat", payload)
      },
      onStateChange = { payload ->
        sendEvent("onStateChange", payload)
      },
      onCountInComplete = { payload ->
        sendEvent("onCountInComplete", payload)
      },
      onError = { message ->
        sendEvent("onError", mapOf("message" to message))
      },
      triggerHaptic = { strength ->
        fireVibrator(strength)
      }
    )
  }

  private val engine by engineHolder

  // A phone call, or headphones that go away, ends the click (2026-12-18). The
  // click mixes with other apps' music on purpose, so it holds no audio focus to
  // lose; the phone's audio mode says when a call starts instead.
  private var modeListener: AudioManager.OnModeChangedListener? = null
  private var noisyReceiver: BroadcastReceiver? = null

  private fun stopRunFromSystem() {
    if (!engineHolder.isInitialized()) return
    try {
      engine.serially { engine.stopFromSystem() }
    } catch (_: Throwable) {
      //
    }
  }

  private fun watchSystemAudio() {
    val context = appContext.reactContext?.applicationContext ?: return
    val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && modeListener == null) {
        val listener = AudioManager.OnModeChangedListener { mode ->
          // A take recording from a Bluetooth mic holds the headset's call link;
          // some phones report that as "in communication". That is our own take,
          // not a call: the click stays.
          @Suppress("DEPRECATION")
          val ownBluetoothMic = audioManager.isBluetoothScoOn
          if (mode == AudioManager.MODE_IN_CALL ||
            mode == AudioManager.MODE_RINGTONE ||
            mode == AudioManager.MODE_CALL_SCREENING ||
            (mode == AudioManager.MODE_IN_COMMUNICATION && !ownBluetoothMic)
          ) {
            stopRunFromSystem()
          }
        }
        audioManager.addOnModeChangedListener(context.mainExecutor, listener)
        modeListener = listener
      }
      if (noisyReceiver == null) {
        val receiver = object : BroadcastReceiver() {
          override fun onReceive(context: Context?, intent: Intent?) {
            stopRunFromSystem()
          }
        }
        val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
          context.registerReceiver(receiver, filter)
        }
        noisyReceiver = receiver
      }
    } catch (_: Throwable) {
      //
    }
  }

  private fun unwatchSystemAudio() {
    val context = appContext.reactContext?.applicationContext ?: return
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        modeListener?.let {
          (context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager)?.removeOnModeChangedListener(it)
        }
      }
      noisyReceiver?.let { context.unregisterReceiver(it) }
    } catch (_: Throwable) {
      //
    }
    modeListener = null
    noisyReceiver = null
  }

  private fun fireVibrator(strength: Double) {
    val context = appContext.reactContext ?: return
    try {
      val vibrator: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        (context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager)
          ?.defaultVibrator
      } else {
        @Suppress("DEPRECATION")
        context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
      }
      if (vibrator?.hasVibrator() != true) return

      val clamped = strength.coerceIn(0.0, 1.0)
      val durationMs = (28 + clamped * 42).roundToInt().toLong()
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val amplitude = (60 + clamped * 195).roundToInt().coerceIn(1, 255)
        vibrator.vibrate(VibrationEffect.createOneShot(durationMs, amplitude))
      } else {
        @Suppress("DEPRECATION")
        vibrator.vibrate(durationMs)
      }
    } catch (_: Throwable) {
      // A failed buzz must never take down the click.
    }
  }

  override fun definition() = ModuleDefinition {
    Name("SongNookMetronome")

    Events("onBeat", "onStateChange", "onCountInComplete", "onError")

    OnCreate {
      watchSystemAudio()
    }

    Function("isAvailable") {
      true
    }

    Function("supportsScheduledCues") {
      true
    }

    Function("supportsPhaseStart") {
      true
    }

    Function("supportsTempoMap") {
      true
    }

    // Map runs fill the stream track past its start threshold (before this, an
    // Android map run never started: silent click). JS keeps older binaries off it.
    Function("supportsPrimedMapStream") {
      true
    }

    Function("supportsSilentBeats") {
      true
    }

    Function("supportsClickStyle") {
      true
    }

    // Part-way loop starts keep their count (a rotated loop, not a seek), 2026-11-17.
    Function("supportsLoopPhase") {
      true
    }

    // A tempo change while playing carries on in place inside configure(), 2026-11-17.
    Function("supportsTempoContinue") {
      true
    }

    // Map runs buzz natively and skip the silent beats of the map (2026-11-18).
    Function("supportsMapRestHaptics") {
      true
    }

    Function("supportsStepPattern") {
      true
    }

    AsyncFunction("configureTempoMap") { segments: List<Map<String, Any?>> ->
      engine.serially { engine.configureTempoMap(segments) }
    }

    AsyncFunction("clearTempoMap") {
      engine.serially { engine.clearTempoMap() }
    }

    AsyncFunction("configure") { config: Map<String, Any?> ->
      engine.serially { engine.configure(config) }
    }

    AsyncFunction("getState") {
      engine.serially { engine.getState() }
    }

    AsyncFunction("setClickVolume") { volume: Double ->
      engine.serially { engine.setClickVolume(volume) }
    }

    AsyncFunction("getGridAnchor") {
      engine.serially { engine.getGridAnchor() }
    }

    AsyncFunction("getCurrentAudioOutputRoute") {
      val context = appContext.reactContext ?: return@AsyncFunction null
      getCurrentAudioOutputRoute(context)
    }

    // Gives back any call route this app holds (Bluetooth SCO, a communication
    // device): playback must never sit in a headset's call profile. True when
    // there was one to give back.
    AsyncFunction("releaseCallAudioRoute") {
      val context = appContext.reactContext ?: return@AsyncFunction false
      releaseCallAudioRoute(context)
    }

    AsyncFunction("getCurrentAudioRouteLatencyMs") {
      // Best-effort: Android has no public total-route-latency API. Omitted fields mean
      // "unknown" — callers must not assume zero.
      val result = mutableMapOf<String, Any>()
      engine.serially { engine.currentOutputLatencyMs() }?.let { result["outputMs"] = it }
      result
    }

    AsyncFunction("start") {
      engine.serially { engine.start(0) }
    }

    AsyncFunction("startCountIn") { bars: Int ->
      engine.serially { engine.start(bars) }
    }

    AsyncFunction("startAtPhase") { offsetMs: Double ->
      engine.serially { engine.startAtPhase(offsetMs) }
    }

    // Random's re-cue in one step: settings, map and start under the engine lock.
    AsyncFunction("restreamAtPhase") { config: Map<String, Any?>, segments: List<Map<String, Any?>>, offsetMs: Double, sinceEpochMs: Double ->
      engine.serially { engine.restreamAtPhase(config, segments, offsetMs, sinceEpochMs) }
    }

    // startAtPhase, with the time since the caller read the offset added natively, so
    // the bridge, the render and the track start don't make the join late (2026-11-17).
    AsyncFunction("startAtPhaseSince") { offsetMs: Double, sinceEpochMs: Double ->
      engine.serially { engine.startAtPhase(offsetMs, sinceEpochMs) }
    }

    AsyncFunction("stop") {
      engine.serially { engine.stop() }
    }

    OnDestroy {
      unwatchSystemAudio()
      if (engineHolder.isInitialized()) engine.serially { engine.stop() }
    }
  }

  private fun releaseCallAudioRoute(context: Context): Boolean {
    val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return false
    var released = false
    try {
      @Suppress("DEPRECATION")
      if (audioManager.isBluetoothScoOn) {
        @Suppress("DEPRECATION")
        audioManager.stopBluetoothSco()
        released = true
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        if (audioManager.communicationDevice?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO) released = true
        audioManager.clearCommunicationDevice()
      }
    } catch (_: Exception) {
      // Best effort: a route we cannot give back is no reason to fail playback.
    }
    return released
  }

  private fun getCurrentAudioOutputRoute(context: Context): Map<String, String>? {
    val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return null
    val outputs = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)

    // Both the A2DP and SCO entries of one headset can be listed at once; when the SCO
    // link is up (Bluetooth mic in use) that is the route audio actually takes.
    @Suppress("DEPRECATION")
    val scoActive = audioManager.isBluetoothScoOn
    // Not on a call, the listening entry (A2DP, or LE Audio) is the route, even when the
    // headset's SCO entry is listed first; picking SCO there read as call mode.
    val listening = setOf(
      AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
      AudioDeviceInfo.TYPE_BLE_HEADSET,
      AudioDeviceInfo.TYPE_BLE_SPEAKER
    )
    val preferredOutput =
      (if (scoActive) outputs.firstOrNull { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO } else null)
        ?: outputs.firstOrNull { it.type in listening }
        ?: outputs.firstOrNull { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }
        ?: outputs.firstOrNull { it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES || it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET }
        ?: outputs.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
        ?: outputs.firstOrNull()
        ?: return null

    val type = when (preferredOutput.type) {
      AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
      AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
      AudioDeviceInfo.TYPE_BLE_HEADSET,
      AudioDeviceInfo.TYPE_BLE_SPEAKER -> "bluetooth"
      AudioDeviceInfo.TYPE_WIRED_HEADPHONES -> "wired_headphones"
      AudioDeviceInfo.TYPE_WIRED_HEADSET -> "wired_headset"
      AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> "speaker"
      else -> "unknown"
    }

    // SCO (the phone-call profile used when a Bluetooth mic is active) and A2DP have very
    // different latencies on the same headphones; callers key calibrations on this.
    val profile = when (preferredOutput.type) {
      AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> "hfp"
      AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> "a2dp"
      AudioDeviceInfo.TYPE_BLE_HEADSET,
      AudioDeviceInfo.TYPE_BLE_SPEAKER -> "le"
      else -> null
    }

    val name = preferredOutput.productName?.toString()?.takeIf { it.isNotBlank() }
      ?: when (type) {
        "bluetooth" -> "Bluetooth audio"
        "wired_headphones" -> "Wired headphones"
        "wired_headset" -> "Wired headset"
        "speaker" -> "Built-in speaker"
        else -> "Audio output"
      }

    val result = mutableMapOf(
      "name" to name,
      "type" to type
    )
    if (profile != null) {
      result["profile"] = profile
    }
    return result
  }
}
