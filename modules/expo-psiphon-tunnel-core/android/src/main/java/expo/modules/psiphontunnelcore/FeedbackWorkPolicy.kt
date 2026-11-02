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

/**
 * WorkManager states of one FeedbackWorker request, mirrored so the pure
 * diagnostics policy below is unit-testable without WorkManager.
 */
enum class FeedbackWorkState { ENQUEUED, RUNNING, SUCCEEDED, FAILED, BLOCKED, CANCELLED }

/** One observed FeedbackWorker request; `runAttemptCount` counts started attempts. */
data class FeedbackWorkSnapshot(
    val workId: String,
    val state: FeedbackWorkState,
    val runAttemptCount: Int,
)

/**
 * Result of observing a scheduled diagnostics upload, as resolved to JS by
 * `awaitFeedbackResult` (`wire` is the exact string contract):
 * - `succeeded`: FeedbackWorker returned success, i.e. tunnel-core reported
 *   the feedback upload completed without error.
 * - `failed`: the request ended FAILED (retry limit or invalid input) or was
 *   CANCELLED.
 * - `retrying`: an attempt ran and failed; WorkManager re-enqueued it with
 *   backoff. Nothing was uploaded yet.
 * - `pending`: still enqueued (e.g. waiting for a network) or running when
 *   the caller's timeout elapsed. Scheduled, not uploaded.
 * - `unknown`: the request ID is invalid, unknown to WorkManager, or could
 *   not be read.
 */
enum class FeedbackWorkResult(val wire: String) {
    SUCCEEDED("succeeded"),
    FAILED("failed"),
    RETRYING("retrying"),
    PENDING("pending"),
    UNKNOWN("unknown"),
}

/** What `sendFeedback` does with the existing unique feedback work. */
sealed class FeedbackScheduleDecision {
    /** An attempt is running, or a request is waiting for its first attempt: observe it. */
    data class Attach(val workId: String) : FeedbackScheduleDecision()

    /** Nothing pending, or only a request waiting out retry backoff: enqueue (REPLACE) a fresh one. */
    object Enqueue : FeedbackScheduleDecision()
}

object FeedbackWorkPolicy {
    /** Upper bound for one JS observation; the worker itself may keep retrying afterwards. */
    const val MAX_OBSERVATION_MS = 5L * 60L * 1000L

    fun scheduleDecision(existing: List<FeedbackWorkSnapshot>): FeedbackScheduleDecision {
        val active = existing.firstOrNull { snapshot ->
            snapshot.state == FeedbackWorkState.RUNNING ||
                snapshot.state == FeedbackWorkState.BLOCKED ||
                (snapshot.state == FeedbackWorkState.ENQUEUED && snapshot.runAttemptCount == 0)
        }
        return if (active != null) FeedbackScheduleDecision.Attach(active.workId) else FeedbackScheduleDecision.Enqueue
    }

    /**
     * The request an `Enqueue` decision replaces because it is waiting out
     * retry backoff after a failed attempt; null when nothing pending is
     * replaced (none, or only finished requests).
     */
    fun backoffRequest(existing: List<FeedbackWorkSnapshot>): FeedbackWorkSnapshot? =
        existing.firstOrNull { snapshot ->
            snapshot.state == FeedbackWorkState.ENQUEUED && snapshot.runAttemptCount > 0
        }

    /**
     * Settled result for one observation, or null to keep observing.
     * `baselineAttempts` is the attempt count at the first observation;
     * `sawRunning` records whether any observation saw RUNNING.
     */
    fun outcome(
        snapshot: FeedbackWorkSnapshot?,
        baselineAttempts: Int,
        sawRunning: Boolean,
    ): FeedbackWorkResult? = when {
        snapshot == null -> FeedbackWorkResult.UNKNOWN
        snapshot.state == FeedbackWorkState.SUCCEEDED -> FeedbackWorkResult.SUCCEEDED
        snapshot.state == FeedbackWorkState.FAILED ||
            snapshot.state == FeedbackWorkState.CANCELLED -> FeedbackWorkResult.FAILED
        snapshot.state == FeedbackWorkState.ENQUEUED &&
            (sawRunning || snapshot.runAttemptCount > baselineAttempts) -> FeedbackWorkResult.RETRYING
        else -> null
    }

    fun clampTimeout(timeoutMs: Double): Long {
        if (timeoutMs.isNaN() || timeoutMs <= 0.0) return 0L
        return minOf(timeoutMs.toLong(), MAX_OBSERVATION_MS)
    }
}

/**
 * Polls one request until `FeedbackWorkPolicy.outcome` settles or the timeout
 * elapses (then `pending`). A read failure settles as `unknown`. Not
 * thread-safe: one observation is driven by one thread.
 */
class FeedbackWorkObservation(
    private val read: () -> FeedbackWorkSnapshot?,
    private val timeoutMs: Long,
    private val nowMs: () -> Long,
) {
    private val startedAtMs = nowMs()
    private var baselineAttempts: Int? = null
    private var sawRunning = false

    /** One poll: the settled result, or null to poll again later. */
    fun poll(): FeedbackWorkResult? {
        val snapshot = try {
            read()
        } catch (error: Exception) {
            if (error is InterruptedException) {
                Thread.currentThread().interrupt()
            }
            return FeedbackWorkResult.UNKNOWN
        }
        val baseline = baselineAttempts ?: (snapshot?.runAttemptCount ?: 0).also { baselineAttempts = it }
        if (snapshot?.state == FeedbackWorkState.RUNNING) {
            sawRunning = true
        }
        FeedbackWorkPolicy.outcome(snapshot, baseline, sawRunning)?.let { return it }
        return if (nowMs() - startedAtMs >= timeoutMs) FeedbackWorkResult.PENDING else null
    }
}
