package com.taptime.nfcingress

import android.content.Intent
import android.nfc.NdefMessage
import android.nfc.NfcAdapter
import android.nfc.Tag
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.MessageDigest

data class PendingNfcCapture(
  val uid: ByteArray,
  val ndef: ByteArray?,
  val wallClockMilliseconds: Long,
  val elapsedRealtimeMilliseconds: Long,
  val processStartElapsedRealtimeMilliseconds: Long,
  val intentOrigin: String
)

object TapTimeNfcIngress {
  private const val PROCESS_START_INTENT = "process_start_intent"
  private const val ACTIVITY_DELIVERY_INTENT = "activity_delivery_intent"

  // Reader teardown can redispatch the same tag. One second covers four JS polling intervals.
  private const val REDISPATCH_WINDOW_MS = 1_000L
  private class AdministrationCard(var holds: Int = 0, var untilElapsed: Long = 0)
  private val administrationCards = mutableMapOf<String, AdministrationCard>()
  private val cleanup by lazy { Handler(Looper.getMainLooper()) }

  @Synchronized
  fun setAdministrationCardHeld(uidHex: String, held: Boolean, startedAt: Long) {
    if (held) {
      administrationCards.getOrPut(uidHex) { AdministrationCard() }.holds++
      val capture = pending
      if (capture?.intentOrigin == ACTIVITY_DELIVERY_INTENT &&
        capture.elapsedRealtimeMilliseconds >= startedAt - REDISPATCH_WINDOW_MS &&
        capture.uid.toHex() == uidHex) pending = null
    } else {
      val card = administrationCards[uidHex] ?: return
      if (--card.holds > 0) return
      card.untilElapsed = SystemClock.elapsedRealtime() + REDISPATCH_WINDOW_MS
      cleanup.postDelayed({ expireCard(uidHex) }, REDISPATCH_WINDOW_MS)
    }
  }

  @Synchronized
  private fun expireCard(uidHex: String) {
    val card = administrationCards[uidHex] ?: return
    if (card.holds == 0 && SystemClock.elapsedRealtime() >= card.untilElapsed) administrationCards.remove(uidHex)
  }

  private fun ByteArray.toHex() = joinToString("") { byte -> "%02X".format(byte) }

  private var deliveries = 0L

  @Synchronized
  fun administrationReadStart() = mapOf(
    "deliveryNumber" to deliveries.toDouble(),
    "elapsedMilliseconds" to SystemClock.elapsedRealtime().toDouble()
  )

  @Synchronized
  fun finishUnidentifiedRead(afterDelivery: Long) {
    // Cancellation can beat DiscoverTag. Only a fresh Activity delivery belongs to that read.
    val capture = pending ?: return
    if (deliveries == afterDelivery || capture.intentOrigin != ACTIVITY_DELIVERY_INTENT) return
    val uid = capture.uid.toHex()
    setAdministrationCardHeld(uid, true, capture.elapsedRealtimeMilliseconds)
    setAdministrationCardHeld(uid, false, capture.elapsedRealtimeMilliseconds)
  }

  private var pending: PendingNfcCapture? = null
  private var processStartIntentWindowOpen = true

  @Synchronized
  fun captureActivityCreateIntent(intent: Intent?, isRestoredCreation: Boolean) {
    val isHistoryLaunch = ((intent?.flags ?: 0)
      and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0
    val isNfcIntent = isNfcIntent(intent)
    if (isHistoryLaunch || (isRestoredCreation && !isNfcIntent)) {
      stripNfcExtras(intent)
      return
    }
    captureIntent(intent, claimProcessStartIntentOrigin())
  }

  @Synchronized
  fun captureActivityDeliveryIntent(intent: Intent?) {
    captureIntent(intent, claimProcessStartIntentOrigin())
  }

  @Synchronized
  fun closeProcessStartIntentWindow() {
    processStartIntentWindowOpen = false
  }

  private fun claimProcessStartIntentOrigin(): String {
    if (!processStartIntentWindowOpen) return ACTIVITY_DELIVERY_INTENT
    processStartIntentWindowOpen = false
    return PROCESS_START_INTENT
  }

  private fun isNfcIntent(intent: Intent?): Boolean {
    // Android 16 dispatches HTTP(S) NFC tags as ACTION_VIEW and retains EXTRA_TAG
    // (Android documentation: "Tag dispatch"). Ordinary links carry no tag evidence.
    if (intent == null || !intent.hasExtra(NfcAdapter.EXTRA_TAG)) return false
    return when (intent.action) {
      NfcAdapter.ACTION_TECH_DISCOVERED,
      NfcAdapter.ACTION_NDEF_DISCOVERED,
      Intent.ACTION_VIEW -> true
      else -> false
    }
  }

  private fun captureIntent(intent: Intent?, intentOrigin: String) {
    if (intent == null || !isNfcIntent(intent)) return
    val tag = runCatching { intent.getParcelableExtra<Tag>(NfcAdapter.EXTRA_TAG) }.getOrNull()
    val ndef = runCatching {
      val message = intent.getParcelableArrayExtra(NfcAdapter.EXTRA_NDEF_MESSAGES)?.singleOrNull() as? NdefMessage
      message?.takeIf { it.records.size == 2 && it.byteArrayLength <= 256 }?.toByteArray()
    }.getOrNull()
    stripNfcExtras(intent)
    if (pending != null) return
    val uid = tag?.id?.copyOf() ?: return
    if (uid.isEmpty() || uid.size > 32) return
    val elapsed = SystemClock.elapsedRealtime()
    val card = if (administrationCards.isEmpty()) null else administrationCards[uid.toHex()]
    if (intentOrigin == ACTIVITY_DELIVERY_INTENT && card != null && (card.holds > 0 || elapsed < card.untilElapsed)) return
    deliveries++
    pending = PendingNfcCapture(
      uid,
      ndef,
      System.currentTimeMillis(),
      elapsed,
      android.os.Process.getStartElapsedRealtime(),
      intentOrigin
    )
  }

  private fun stripNfcExtras(intent: Intent?) {
    if (intent == null || !isNfcIntent(intent)) return
    intent.removeExtra(NfcAdapter.EXTRA_TAG)
    intent.removeExtra(NfcAdapter.EXTRA_ID)
    intent.removeExtra(NfcAdapter.EXTRA_NDEF_MESSAGES)
    intent.data = null
  }

  @Synchronized
  fun consume(): PendingNfcCapture? {
    val captured = pending
    pending = null
    return captured
  }

  @Synchronized
  fun hasPending(): Boolean = pending != null

  @Synchronized
  fun pendingEvidence(): PendingNfcCapture? = pending

  @Synchronized
  fun clear() {
    pending = null
  }
}

class TapTimeNfcIngressModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TapTimeNfcIngress")

    Function("setupNotConfigured") {
      android.util.Log.i("TapturaNfc", "sun_not_configured")
      Unit
    }

    Function("administrationReadStart") { TapTimeNfcIngress.administrationReadStart() }
    Function("finishUnidentifiedRead") { afterDelivery: Double ->
      TapTimeNfcIngress.finishUnidentifiedRead(afterDelivery.toLong())
    }

    Function("setAdministrationCardHeld") { uidHex: String, held: Boolean, startedAt: Double ->
      TapTimeNfcIngress.setAdministrationCardHeld(uidHex, held, startedAt.toLong())
    }

    Function("consume") {
      TapTimeNfcIngress.consume()?.let { capture ->
        mapOf(
          "ndef" to capture.ndef?.map { byte -> byte.toInt() and 0xff },
          "uid" to capture.uid.map { byte -> byte.toInt() and 0xff },
          "wallClockMilliseconds" to capture.wallClockMilliseconds.toDouble(),
          "elapsedRealtimeMilliseconds" to capture.elapsedRealtimeMilliseconds.toDouble()
        )
      }
    }

    Function("hasPending") {
      TapTimeNfcIngress.hasPending()
    }

    Function("readPendingEvidence") {
      val capture = TapTimeNfcIngress.pendingEvidence() ?: return@Function null
      val context = appContext.reactContext
        ?: throw IllegalStateException("Android application context is unavailable")
      val bootCount = Settings.Global.getInt(
        context.contentResolver,
        Settings.Global.BOOT_COUNT,
        -1
      )
      if (bootCount < 0) {
        throw IllegalStateException("Android boot marker is unavailable")
      }
      val markerInput = "${Build.FINGERPRINT}:$bootCount"
      val bootMarker = MessageDigest.getInstance("SHA-256")
        .digest(markerInput.toByteArray(Charsets.UTF_8))
        .joinToString(separator = "") { byte ->
          ((byte.toInt() and 0xff) + 0x100).toString(16).substring(1)
        }
      mapOf(
        "bootMarker" to bootMarker,
        "intentOrigin" to capture.intentOrigin,
        "processStartElapsedRealtimeMilliseconds" to
          capture.processStartElapsedRealtimeMilliseconds.toDouble(),
        "elapsedRealtimeMilliseconds" to capture.elapsedRealtimeMilliseconds.toDouble()
      )
    }

    Function("clear") {
      TapTimeNfcIngress.clear()
    }

    Function("closeProcessStartIntentWindow") {
      TapTimeNfcIngress.closeProcessStartIntentWindow()
    }
  }
}
