package com.isavecloud.agent.enroll

import android.app.Activity
import android.app.KeyguardManager
import android.app.admin.DevicePolicyManager
import android.content.Context
import com.isavecloud.agent.DeviceCommandDispatcher
import com.isavecloud.agent.DeviceProtectionController
import com.isavecloud.agent.SharedPreferencesCommandJournal
import com.isavecloud.agent.hardening.DevicePolicyHardeningAdmin
import com.isavecloud.agent.hardening.HardeningSync
import com.isavecloud.agent.r6.R6RequestSigner
import com.isavecloud.agent.r6.R6SignedAgentApi
import android.content.pm.ApplicationInfo
import android.graphics.Typeface
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import com.isavecloud.agent.r6.KeystoreDeviceKey
import com.isavecloud.agent.r6.UrlConnectionTransport
import com.isavecloud.agent.sync.AgentSyncScheduler
import java.util.concurrent.Executors

/**
 * Enrollment screen. The owner signs in to their iSaveCloud account elsewhere, authorizes this device and gets a short-lived, single-use code.
 * This screen takes that code and the device ID. It never asks for, receives or sends the owner's password or login token.
 */
/** Enrollment waits longer than other agent requests: the server verifies the attestation chain and its revocation status before it answers. */
private const val ENROLLMENT_TIMEOUT_MS = 30_000

class EnrollmentActivity : Activity() {
    private val worker = Executors.newSingleThreadExecutor()
    private lateinit var store: EnrollmentStore
    private lateinit var device: EditText
    private lateinit var code: EditText
    private lateinit var server: EditText
    private lateinit var go: Button
    private lateinit var link: Button
    private lateinit var commands: Button
    private lateinit var hardening: Button
    private lateinit var progress: ProgressBar
    private lateinit var status: TextView

    private val debuggable get() = applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE) // the code is not screenshot- or recents-visible
        store = SharedPreferencesEnrollmentStore(this)
        val pad = (16 * resources.displayMetrics.density).toInt()
        fun label(text: String, bold: Boolean = false) = TextView(this).apply { this.text = text; if (bold) setTypeface(typeface, Typeface.BOLD); setPadding(0, pad / 2, 0, 0) }
        fun field(hint: String, mono: Boolean = false) = EditText(this).apply {
            this.hint = hint; isSingleLine = true; importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD
            if (mono) typeface = Typeface.MONOSPACE
        }
        device = field("Device ID")
        code = field("Authorization code (43 characters)", mono = true)
        server = field("Server, e.g. https://api.example.com").apply { inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI }
        go = Button(this).apply { text = "Enroll this device"; setOnClickListener { submit() } }
        link = Button(this).apply { text = "Check signed connection"; setOnClickListener { checkLink() } }
        commands = Button(this).apply { text = "Check for lock commands"; setOnClickListener { checkCommands() } }
        hardening = Button(this).apply { text = "Sync anti-theft hardening"; setOnClickListener { syncHardening() } }
        progress = ProgressBar(this).apply { visibility = View.GONE; isIndeterminate = true }
        status = TextView(this)

        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL; setPadding(pad, pad, pad, pad)
            addView(label("Enroll this device", bold = true).apply { textSize = 22f })
            addView(label("In your iSaveCloud account, choose this device and start agent enrollment. You will get a device ID and a code. " +
                "The code works once and expires after 10 minutes. If an attempt fails, it may be used up and you will need a new one. " +
                "Never enter your password here: this app does not need it."))
            addView(label("Device ID")); addView(device)
            addView(label("Authorization code")); addView(code)
            addView(label("Server")); addView(server)
            addView(go); addView(link); addView(commands); addView(hardening); addView(progress); addView(status)
        }
        setContentView(ScrollView(this).apply { addView(column) })
        showCurrentState()
    }

    private fun showCurrentState() {
        val state = store.load() ?: return
        // An enrolled device checks in by itself from now on (about every 15 minutes, on a push wake-up and after a restart). The buttons stay for testing.
        AgentSyncScheduler.ensurePeriodic(this)
        status.text = "Enrolled as device ${state.deviceId}\nKey ${state.keyId}\nKey protection: ${state.securityLevel}${if (state.strongBoxBacked) " (StrongBox)" else ""}" +
            "\nBackground check-in: on (about every 15 minutes, and when the server sends a wake-up)"
    }

    private fun checkLink() {
        val state = store.load() ?: run { status.text = "This device is not enrolled yet."; return }
        link.isEnabled = false; progress.visibility = View.VISIBLE; status.text = "Sending one signed request…"
        worker.execute {
            val result = try { SignedLinkCheck(UrlConnectionTransport()).run(state, KeystoreDeviceKey(this).signingKey(state.keyAlias)) }
            catch (e: Exception) { null }
            runOnUiThread {
                link.isEnabled = true; progress.visibility = View.GONE
                status.text = when (result) {
                    is LinkResult.Ok -> "The server accepted the signed request (no account token sent). Commands waiting: ${result.pendingCommands}."
                    is LinkResult.Refused -> "The server refused the signed request: ${result.status} ${result.code ?: ""}"
                    LinkResult.Unreachable -> "The server could not be reached."
                    null -> "This device's key could not sign the request."
                }
            }
        }
    }

    /** Pulls and handles waiting commands once. An ANDROID_DEVICE_OWNER_LOCK command really locks this device; use a test device record. */
    private fun checkCommands() {
        val state = store.load() ?: run { status.text = "This device is not enrolled yet."; return }
        commands.isEnabled = false; progress.visibility = View.VISIBLE; status.text = "Checking for lock commands…"
        worker.execute {
            val message = try {
                val signer = R6RequestSigner(state.keyId, state.deviceId, KeystoreDeviceKey(this).signingKey(state.keyAlias))
                val api = R6SignedAgentApi(state.baseUrl, signer, UrlConnectionTransport())
                val handled = DeviceCommandDispatcher(SharedPreferencesCommandJournal(this), api, DeviceProtectionController(this)).pollOnce()
                "Handled $handled command(s)."
            } catch (e: Exception) { "Could not complete the check (${e.javaClass.simpleName}: ${e.message?.take(120)})." }
            runOnUiThread { commands.isEnabled = true; progress.visibility = View.GONE; status.text = message }
        }
    }

    /** Applies the owner's hardening policy (Device Owner only), reads each restriction back from Android and reports both. It never wipes or resets anything. */
    private val NL = System.lineSeparator()

    private fun syncHardening() {
        val state = store.load() ?: run { status.text = "This device is not enrolled yet."; return }
        hardening.isEnabled = false; progress.visibility = View.VISIBLE; status.text = "Syncing the hardening policy…"
        worker.execute {
            val message = try {
                val signer = R6RequestSigner(state.keyId, state.deviceId, KeystoreDeviceKey(this).signingKey(state.keyAlias))
                val outcome = HardeningSync(R6SignedAgentApi(state.baseUrl, signer, UrlConnectionTransport()), DevicePolicyHardeningAdmin(this)).syncOnce()
                "Policy version ${outcome.version}:" + NL + outcome.restrictions.entries.joinToString(NL) { (name, r) -> "$name: accepted=${r.first}, read back=${r.second}" } +
                    NL + "Factory reset protection: ${outcome.frpState}"
            } catch (e: Exception) { "Could not sync the policy (${e.javaClass.simpleName}: ${e.message?.take(120)})." }
            runOnUiThread { hardening.isEnabled = true; progress.visibility = View.GONE; status.text = message }
        }
    }

    private fun submit() {
        val deviceId = device.text.toString(); val authorization = code.text.toString(); val baseUrl = server.text.toString()
        code.setText("") // the code is not kept on screen after it is used
        go.isEnabled = false; progress.visibility = View.VISIBLE; status.text = "Creating a hardware-backed key and contacting the server…"
        // TEST ONLY: an emulator may enroll with a software key, and only in a debug build made for the remote-lock emulator test.
        val emulatorTest = com.isavecloud.agent.BuildConfig.EMULATOR_TEST_ATTESTATION && EmulatorCheck.isEmulator()
        val client = EnrollmentClient(KeystoreDeviceKey(this), UrlConnectionTransport(ENROLLMENT_TIMEOUT_MS), store, KeystoreDeviceKey.Companion::aliasFor,
            allowSoftwareKeyForEmulatorTest = emulatorTest)
        worker.execute {
            val result = try { client.enroll(deviceId, authorization, baseUrl, allowCleartext = debuggable) }
            catch (e: Exception) { EnrollmentResult.Failed(Failure.SERVER_ERROR, "Unexpected error (${e.javaClass.simpleName}). This device is not enrolled.", CodeState.CONSUMED_OR_UNKNOWN) }
            runOnUiThread {
                go.isEnabled = true; progress.visibility = View.GONE
                when (result) {
                    is EnrollmentResult.Enrolled -> { showCurrentState(); AgentSyncScheduler.syncSoon(this, "ENROLLED") }
                    is EnrollmentResult.Failed -> status.text = result.message
                }
            }
        }
    }

    override fun onDestroy() { worker.shutdown(); super.onDestroy() }
}
