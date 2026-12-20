package expo.modules.callaudio

import android.content.Context
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Voice chat sound on Android. A call plays through the earpiece unless told otherwise, so while
 * you're in voice this sends it to the loudspeaker, or to headphones when some are plugged in or
 * connected (and follows them in and out). Leaving voice puts the phone back the way it was.
 */
class CallAudioModule : Module() {
  private val audioManager: AudioManager?
    get() = appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

  /** The phone's audio mode before voice started; null while not in voice. */
  private var modeBefore: Int? = null

  private val deviceWatcher = object : AudioDeviceCallback() {
    override fun onAudioDevicesAdded(addedDevices: Array<out AudioDeviceInfo>?) = route()
    override fun onAudioDevicesRemoved(removedDevices: Array<out AudioDeviceInfo>?) = route()
  }

  override fun definition() = ModuleDefinition {
    Name("CallAudio")

    Function("start") { start() }

    Function("stop") { stop() }

    OnDestroy { stop() }
  }

  private fun start() {
    val am = audioManager ?: return
    if (modeBefore == null) {
      modeBefore = am.mode
      am.registerAudioDeviceCallback(deviceWatcher, null)
    }
    am.mode = AudioManager.MODE_IN_COMMUNICATION
    route()
  }

  /** Headphones if there are any, else the loudspeaker. */
  private fun route() {
    val am = audioManager ?: return
    if (modeBefore == null) return
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      val devices = am.availableCommunicationDevices
      val pick = PREFERRED.firstNotNullOfOrNull { type -> devices.firstOrNull { it.type == type } }
      if (pick != null && am.communicationDevice?.id != pick.id) am.setCommunicationDevice(pick)
    } else {
      @Suppress("DEPRECATION")
      val headphones = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any {
        it.type == AudioDeviceInfo.TYPE_WIRED_HEADSET ||
          it.type == AudioDeviceInfo.TYPE_WIRED_HEADPHONES ||
          it.type == AudioDeviceInfo.TYPE_USB_HEADSET ||
          it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
      }
      @Suppress("DEPRECATION")
      am.isSpeakerphoneOn = !headphones
    }
  }

  private fun stop() {
    val am = audioManager ?: return
    val before = modeBefore ?: return
    modeBefore = null
    am.unregisterAudioDeviceCallback(deviceWatcher)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      am.clearCommunicationDevice()
    } else {
      @Suppress("DEPRECATION")
      am.isSpeakerphoneOn = false
    }
    am.mode = before
  }

  private companion object {
    val PREFERRED = listOf(
      AudioDeviceInfo.TYPE_WIRED_HEADSET,
      AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
      AudioDeviceInfo.TYPE_USB_HEADSET,
      AudioDeviceInfo.TYPE_BLE_HEADSET,
      AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
      AudioDeviceInfo.TYPE_BUILTIN_SPEAKER,
    )
  }
}
