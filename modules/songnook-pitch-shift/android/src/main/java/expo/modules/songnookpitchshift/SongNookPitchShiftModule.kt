package expo.modules.songnookpitchshift

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.Executors
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.withContext

class SongNookPitchShiftModule : Module() {
  private val engineHolder = lazy {
    SongNookPitchShiftPracticeEngine(
      context = appContext.reactContext ?: throw IllegalStateException("React context unavailable"),
      onStateChange = { payload ->
        sendEvent("onStateChange", payload)
      },
      onPlaybackEnded = { payload ->
        sendEvent("onPlaybackEnded", payload)
      },
      onError = { message ->
        sendEvent("onError", mapOf("message" to message))
      },
    )
  }
  private val engine by engineHolder

  // The media session's service announces a pause that came from the system
  // (expo-audio patch, AudioControlsService.ACTION_SYSTEM_PAUSE). Registered on
  // the application context: it must still answer when the task is swiped away.
  private var systemPauseReceiver: BroadcastReceiver? = null

  private fun registerSystemPauseReceiver() {
    if (systemPauseReceiver != null) return
    val context = appContext.reactContext?.applicationContext ?: return
    val receiver = object : BroadcastReceiver() {
      override fun onReceive(context: Context?, intent: Intent?) {
        if (engineHolder.isInitialized()) {
          try {
            if (intent?.action == SYSTEM_PLAY_ACTION) {
              engine.playFromSystem(isVoice = intent.getBooleanExtra(EXTRA_PLAYER_MUTED, false))
            } else {
              engine.pauseFromSystem()
            }
          } catch (_: Exception) {
            // A pause that cannot land is not worth a crash.
          }
        }
      }
    }
    val filter = IntentFilter(SYSTEM_PAUSE_ACTION).apply { addAction(SYSTEM_PLAY_ACTION) }
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        context.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        context.registerReceiver(receiver, filter)
      }
      systemPauseReceiver = receiver
    } catch (_: Exception) {
      systemPauseReceiver = null
    }
  }

  private fun unregisterSystemPauseReceiver() {
    val receiver = systemPauseReceiver ?: return
    systemPauseReceiver = null
    try {
      appContext.reactContext?.applicationContext?.unregisterReceiver(receiver)
    } catch (_: Exception) {
      //
    }
  }

  private val renderer by lazy {
    SongNookPitchShiftRenderer(
      context = appContext.reactContext ?: throw IllegalStateException("React context unavailable"),
    )
  }

  // Expo runs every plain AsyncFunction on ONE shared thread for all modules — the recorder,
  // the file system and the metronome included. A full-file decode there made Record, Redo
  // and Save wait out the whole file (2026-09-21). The renderer is stateless (its cancel flag
  // is atomic), so its long jobs get threads of their own: background waveform decodes at
  // low priority, and renders the user is waiting on (trim, mix, pitch) separately so an
  // export never queues behind a backlog decode. One thread each keeps the old
  // one-at-a-time behaviour within each kind, which the MediaCodec pool relies on.
  private val waveformDispatcher = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "songnook-waveform").apply { priority = Thread.MIN_PRIORITY + 1 }
  }.asCoroutineDispatcher()
  private val renderDispatcher = Executors.newSingleThreadExecutor { runnable ->
    Thread(runnable, "songnook-render")
  }.asCoroutineDispatcher()

  override fun definition() = ModuleDefinition {
    Name("SongNookPitchShift")

    Events("onStateChange", "onPlaybackEnded", "onError")

    OnCreate {
      registerSystemPauseReceiver()
    }

    Function("isAvailable") {
      true
    }

    AsyncFunction("getCapabilities") {
      engine.getCapabilities()
    }

    AsyncFunction("getPlaybackState") {
      engine.getState()
    }

    AsyncFunction("loadForPractice") { request: Map<String, Any?> ->
      engine.loadForPractice(request)
    }

    AsyncFunction("play") {
      engine.play()
    }

    AsyncFunction("pause") {
      engine.pause()
    }

    AsyncFunction("stop") {
      engine.stop()
    }

    AsyncFunction("unload") {
      engine.unload()
    }

    AsyncFunction("seekTo") { positionMs: Double ->
      engine.seekTo(positionMs)
    }

    AsyncFunction("setPlaybackRate") { rate: Double ->
      engine.setPlaybackRate(rate)
    }

    AsyncFunction("setPitchShiftSemitones") { semitones: Int ->
      engine.setPitchShiftSemitones(semitones)
    }

    AsyncFunction("setSound") { request: Map<String, Any?> ->
      engine.setSound(request)
    }

    AsyncFunction("setPlayAlongClick") { request: Map<String, Any?>? ->
      engine.setPlayAlongClick(request)
    }

    AsyncFunction("renderPitchShiftedFile") Coroutine { request: Map<String, Any?> ->
      withContext(renderDispatcher) { renderer.renderFile(request) }
    }

    AsyncFunction("renderMixedFile") Coroutine { request: Map<String, Any?> ->
      withContext(renderDispatcher) { renderer.renderMixedFile(request) }
    }

    AsyncFunction("decodeToWav") Coroutine { request: Map<String, Any?> ->
      withContext(renderDispatcher) { renderer.decodeToWav(request) }
    }

    AsyncFunction("renderTrim") Coroutine { request: Map<String, Any?> ->
      withContext(renderDispatcher) { renderer.renderTrim(request) }
    }

    // Video import: the video's sound as an .m4a, the picture dropped. A render the
    // user is waiting on, so it shares the render thread.
    AsyncFunction("extractAudioTrack") Coroutine { request: Map<String, Any?> ->
      withContext(renderDispatcher) { renderer.extractAudioTrack(request) }
    }

    AsyncFunction("computeWaveform") Coroutine { request: Map<String, Any?> ->
      withContext(waveformDispatcher) { renderer.computeWaveform(request) }
    }

    // The Sound drawer's Auto: loudness, rumble and hiss of one clip (SongNookSoundAnalysis.kt).
    AsyncFunction("analyzeSound") Coroutine { request: Map<String, Any?> ->
      withContext(waveformDispatcher) {
        analyzeSound(appContext.reactContext ?: throw IllegalStateException("React context unavailable"), request)
      }
    }

    // Cheap container-metadata duration probe (no decode). Import uses it to fill
    // every clip's length at import time; feature-detected in JS.
    AsyncFunction("getAudioDurationMs") { request: Map<String, Any?> ->
      renderer.getAudioDurationMs(request)
    }

    // Preempt in-flight/queued waveform decodes carrying an epoch older than `epoch`.
    // Called by JS when playback starts so the decoder frees the MediaCodec pool.
    Function("cancelActiveWaveform") { epoch: Double ->
      renderer.cancelActiveWaveform(epoch.toLong())
    }

    OnDestroy {
      unregisterSystemPauseReceiver()
      if (engineHolder.isInitialized()) engine.unload()
      waveformDispatcher.close()
      renderDispatcher.close()
    }
  }
}

private const val SYSTEM_PAUSE_ACTION = "expo.modules.audio.action.SYSTEM_PAUSE"
private const val EXTRA_PLAYER_MUTED = "playerMuted"
private const val SYSTEM_PLAY_ACTION = "expo.modules.audio.action.SYSTEM_PLAY"
