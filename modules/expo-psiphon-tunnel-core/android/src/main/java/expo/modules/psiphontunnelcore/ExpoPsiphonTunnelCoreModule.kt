/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */
package expo.modules.psiphontunnelcore

import android.content.Context
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.UUID

class ExpoPsiphonTunnelCoreModule : Module() {
    private val context: Context
        get() = appContext.reactContext ?: throw Exceptions.AppContextLost()

    private lateinit var conduitServiceInteractor: ConduitServiceInteractor
    private var hasInproxyObservers = false
    private var hasIpcObservers = false
    private var isIpcListenerRegistered = false
    private var isInteractorStarted = false
    private var isClaimStatusListenerRegistered = false
    private val mainHandler = Handler(Looper.getMainLooper())

    private val ipcEventListener = {
        flushPendingIpcEvents()
    }

    private val claimStatusListener: (ClaimStatusReport) -> Unit = { report ->
        val payload = mapOf("status" to report.toJson().toString())
        mainHandler.post { sendEvent("ryveClaimStatus", payload) }
    }

    override fun definition() = ModuleDefinition {
        Name("ExpoPsiphonTunnelCoreModule")

        Events("inproxyEvent", "ipcEvent", "ryveClaimStatus")

        OnCreate {
            conduitServiceInteractor = ConduitServiceInteractor(context.applicationContext)
            if (appContext.currentActivity != null) {
                startInteractorIfNeeded()
            }
            LogsMaintenanceWorker.schedule(context.applicationContext)
        }

        OnActivityEntersForeground {
            startInteractorIfNeeded()
        }

        OnActivityEntersBackground {
            stopInteractorIfNeeded()
        }

        OnDestroy {
            stopInteractorIfNeeded()
            if (::conduitServiceInteractor.isInitialized) {
                conduitServiceInteractor.onDestroy()
            }
            unregisterIpcListenerIfNeeded()
            unregisterClaimStatusListenerIfNeeded()
        }

        // The last claim status report Ryve sent (`reportClaimStatus`), as
        // `{"schema":1,"checked":[...],"claimed":[...],"receivedAt":<ms>}`,
        // or null when there is none.
        AsyncFunction("getRyveClaimStatus") { promise: Promise ->
            promise.resolve(
                StationClaimStatusAndroid.store(context).readReport()?.toJson()?.toString(),
            )
        }

        // The public keys of the Cloud stations of the account signed in on
        // this device, returned to Ryve by `fetchStationPublicKeys`. An empty
        // list clears them (signed out).
        AsyncFunction("setHostedStationPublicKeys") { keys: List<String>, promise: Promise ->
            val distinct = keys.distinct()
            if (distinct.size > ClaimStatusReports.MAX_KEYS ||
                distinct.any { !StationPublicKeys.isPublicKey(it) }
            ) {
                promise.reject("INVALID_KEYS", "Invalid station public keys", null)
                return@AsyncFunction
            }
            try {
                StationClaimStatusAndroid.store(context).writeHostedKeys(distinct)
                promise.resolve(null)
            } catch (e: Exception) {
                promise.reject("SAVE_FAILED", "Failed to save station public keys", e)
            }
        }

        // E2E and debug builds: accepts a claim status report as if Ryve had
        // sent it (same validation, storage and event). Release builds reject.
        AsyncFunction("injectRyveClaimStatusForTesting") { statusJson: String, promise: Promise ->
            if (!BuildConfig.E2E_TEST_HOOKS) {
                promise.reject("UNAVAILABLE", "Not available in this build", null)
                return@AsyncFunction
            }
            val accepted = StationClaimStatusAndroid
                .ipc(context) { }
                .acceptReport(statusJson)
            if (accepted) {
                promise.resolve(null)
            } else {
                promise.reject("INVALID_REPORT", "Claim status report rejected", null)
            }
        }

        OnStartObserving("ryveClaimStatus") {
            registerClaimStatusListenerIfNeeded()
        }

        OnStopObserving("ryveClaimStatus") {
            unregisterClaimStatusListenerIfNeeded()
        }

        Function("logInfo") { tag: String, message: String ->
            AppLogStore.info(context.applicationContext, tag, message)
        }

        Function("logError") { tag: String, message: String ->
            AppLogStore.error(context.applicationContext, tag, message)
        }

        Function("logWarn") { tag: String, message: String ->
            AppLogStore.warn(context.applicationContext, tag, message)
        }

        // Schedules the diagnostics upload and resolves with the WorkManager
        // request ID: scheduling only, never upload success. A request that is
        // running or waiting for its first attempt is observed instead of
        // duplicated; one waiting out retry backoff is replaced so a user retry
        // starts a fresh attempt. See FeedbackWorkPolicy.
        AsyncFunction("sendFeedback") { inproxyId: String, promise: Promise ->
            try {
                val appContext = context.applicationContext
                val workManager = WorkManager.getInstance(appContext)
                val existing = workManager.getWorkInfosForUniqueWork(FeedbackWorker.UNIQUE_WORK_NAME)
                    .get()
                    .map { workInfo -> workInfo.toFeedbackWorkSnapshot() }
                val decision = FeedbackWorkPolicy.scheduleDecision(existing)
                if (decision is FeedbackScheduleDecision.Attach) {
                    AppLogStore.info(
                        appContext,
                        "ExpoPsiphonTunnelCoreModule",
                        "Feedback upload already pending",
                    )
                    promise.resolve(decision.workId)
                    return@AsyncFunction
                }

                val inputData = FeedbackWorker.createInputData(inproxyId)
                val feedbackId = inputData.getString(FeedbackWorker.INPUT_FEEDBACK_ID)
                    ?: throw IllegalStateException("Missing generated feedback ID")
                AppLogStore.info(
                    appContext,
                    "ExpoPsiphonTunnelCoreModule",
                    "Feedback upload requested: $feedbackId",
                )
                FeedbackWorker.createFeedbackSnapshot(appContext, feedbackId)
                val request = OneTimeWorkRequestBuilder<FeedbackWorker>()
                    .setInputData(inputData)
                    .addTag(FeedbackWorker.tagForFeedbackId(feedbackId))
                    .setConstraints(
                        Constraints.Builder()
                            .setRequiredNetworkType(NetworkType.CONNECTED)
                            .build(),
                    )
                    .build()
                workManager
                    .enqueueUniqueWork(
                        FeedbackWorker.UNIQUE_WORK_NAME,
                        ExistingWorkPolicy.REPLACE,
                        request,
                    )
                val replaced = FeedbackWorkPolicy.backoffRequest(existing)
                AppLogStore.info(
                    appContext,
                    "ExpoPsiphonTunnelCoreModule",
                    if (replaced == null) {
                        "Feedback upload enqueued"
                    } else {
                        "Feedback upload enqueued, replacing request waiting to retry " +
                            "(state=${replaced.state}, attempts=${replaced.runAttemptCount})"
                    },
                )

                promise.resolve(request.id.toString())
            } catch (error: Exception) {
                if (error is InterruptedException) {
                    Thread.currentThread().interrupt()
                }
                AppLogStore.error(
                    context.applicationContext,
                    "ExpoPsiphonTunnelCoreModule",
                    "Failed to schedule feedback upload: ${error.message}",
                )
                promise.reject("ERR_FEEDBACK_UPLOAD_FAILED", "Failed to schedule feedback upload", error)
            }
        }

        // Observes a request returned by sendFeedback until it settles or the
        // timeout elapses; resolves FeedbackWorkResult.wire. Never rejects.
        AsyncFunction("awaitFeedbackResult") { workId: String, timeoutMs: Double, promise: Promise ->
            val id = try {
                UUID.fromString(workId)
            } catch (_: IllegalArgumentException) {
                null
            }
            if (id == null) {
                promise.resolve(FeedbackWorkResult.UNKNOWN.wire)
                return@AsyncFunction
            }
            val appContext = context.applicationContext
            val workManager = WorkManager.getInstance(appContext)
            FeedbackWorkObserver.observe(
                read = {
                    val workInfo: WorkInfo? = workManager.getWorkInfoById(id).get()
                    workInfo?.toFeedbackWorkSnapshot()
                },
                timeoutMs = FeedbackWorkPolicy.clampTimeout(timeoutMs),
            ) { result ->
                AppLogStore.info(
                    appContext,
                    "ExpoPsiphonTunnelCoreModule",
                    "Feedback upload observation: ${result.wire}",
                )
                promise.resolve(result.wire)
            }
        }

        AsyncFunction("toggleInProxy") { params: Map<String, Any?>, promise: Promise ->
            try {
                val parsed = InproxyParameters.fromMap(params)
                if (parsed == null) {
                    promise.reject("INVALID_PARAMS", "Invalid in-proxy parameters", null)
                    return@AsyncFunction
                }
                InproxyForegroundService.toggle(context.applicationContext, parsed)
                promise.resolve(null)
            } catch (e: Exception) {
                promise.reject("TOGGLE_INPROXY_ERROR", "Failed to toggle in-proxy", e)
            }
        }

        AsyncFunction("paramsChanged") { params: Map<String, Any?>, promise: Promise ->
            try {
                val parsed = InproxyParameters.fromMap(params)
                if (parsed == null) {
                    promise.reject("INVALID_PARAMS", "Invalid in-proxy parameters", null)
                    return@AsyncFunction
                }
                InproxyForegroundService.paramsChanged(context.applicationContext, parsed)
                promise.resolve(null)
            } catch (e: Exception) {
                promise.reject("PARAMS_CHANGED_ERROR", "Failed to update in-proxy params", e)
            }
        }

        AsyncFunction("stopInProxy") { promise: Promise ->
            try {
                InproxyForegroundService.stop(context.applicationContext)
                promise.resolve(null)
            } catch (e: Exception) {
                promise.reject("STOP_INPROXY_ERROR", "Failed to stop in-proxy", e)
            }
        }

        Function("emitCurrentInproxyState") {
            requestCurrentInproxyStateIfReady()
        }

        OnStartObserving("inproxyEvent") {
            hasInproxyObservers = true
            requestCurrentInproxyStateIfReady()
        }

        OnStopObserving("inproxyEvent") {
            hasInproxyObservers = false
        }

        OnStartObserving("ipcEvent") {
            hasIpcObservers = true
            registerIpcListenerIfNeeded()
            flushPendingIpcEvents()
        }

        OnStopObserving("ipcEvent") {
            hasIpcObservers = false
            unregisterIpcListenerIfNeeded()
        }
    }

    private fun startInteractorIfNeeded() {
        if (!::conduitServiceInteractor.isInitialized || isInteractorStarted) {
            return
        }
        conduitServiceInteractor.onStart { eventType, eventData ->
            if (!hasInproxyObservers) {
                return@onStart
            }
            emitInproxyEvent(eventType, eventData)
        }
        isInteractorStarted = true
    }

    private fun stopInteractorIfNeeded() {
        if (!::conduitServiceInteractor.isInitialized || !isInteractorStarted) {
            return
        }
        conduitServiceInteractor.onStop()
        isInteractorStarted = false
    }

    private fun requestCurrentInproxyStateIfReady() {
        if (!::conduitServiceInteractor.isInitialized) {
            return
        }
        startInteractorIfNeeded()
        conduitServiceInteractor.requestCurrentState()
    }

    private fun emitInproxyEvent(eventType: String, eventData: Bundle) {
        val data = bundleToMap(eventData)
        val payload = mapOf(
            "type" to eventType,
            "data" to data,
        )
        sendEvent("inproxyEvent", payload)
    }

    private fun emitIpcEvent(eventType: String, eventData: Bundle) {
        val data = bundleToMap(eventData)
        val payload = mapOf(
            "type" to eventType,
            "data" to data,
        )
        sendEvent("ipcEvent", payload)
    }

    private fun flushPendingIpcEvents() {
        if (!hasIpcObservers) {
            return
        }
        IpcEventQueue.drainPending().forEach { pendingEvent ->
            emitIpcEvent(pendingEvent.eventType, pendingEvent.eventData)
        }
    }

    private fun registerIpcListenerIfNeeded() {
        if (isIpcListenerRegistered) {
            return
        }
        IpcEventQueue.registerListener(ipcEventListener)
        isIpcListenerRegistered = true
    }

    private fun unregisterIpcListenerIfNeeded() {
        if (!isIpcListenerRegistered) {
            return
        }
        IpcEventQueue.unregisterListener(ipcEventListener)
        isIpcListenerRegistered = false
    }

    private fun registerClaimStatusListenerIfNeeded() {
        if (isClaimStatusListenerRegistered) {
            return
        }
        ClaimStatusEvents.addListener(claimStatusListener)
        isClaimStatusListenerRegistered = true
    }

    private fun unregisterClaimStatusListenerIfNeeded() {
        if (!isClaimStatusListenerRegistered) {
            return
        }
        ClaimStatusEvents.removeListener(claimStatusListener)
        isClaimStatusListenerRegistered = false
    }

    private fun bundleToMap(bundle: Bundle): Map<String, Any?> {
        val map = mutableMapOf<String, Any?>()
        for (key in bundle.keySet()) {
            map[key] = toSerializableValue(bundle.get(key))
        }
        return map
    }

    private fun toSerializableValue(value: Any?): Any? {
        return when (value) {
            is Bundle -> bundleToMap(value)
            is IntArray -> value.toList()
            is DoubleArray -> value.toList()
            is LongArray -> value.toList()
            is Array<*> -> value.map { element -> toSerializableValue(element) }
            is List<*> -> value.map { element -> toSerializableValue(element) }
            else -> value
        }
    }
}
