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

import android.os.SystemClock
import androidx.work.WorkInfo
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

fun WorkInfo.State.toFeedbackWorkState(): FeedbackWorkState = when (this) {
    WorkInfo.State.ENQUEUED -> FeedbackWorkState.ENQUEUED
    WorkInfo.State.RUNNING -> FeedbackWorkState.RUNNING
    WorkInfo.State.SUCCEEDED -> FeedbackWorkState.SUCCEEDED
    WorkInfo.State.FAILED -> FeedbackWorkState.FAILED
    WorkInfo.State.BLOCKED -> FeedbackWorkState.BLOCKED
    WorkInfo.State.CANCELLED -> FeedbackWorkState.CANCELLED
}

fun WorkInfo.toFeedbackWorkSnapshot(): FeedbackWorkSnapshot =
    FeedbackWorkSnapshot(id.toString(), state.toFeedbackWorkState(), runAttemptCount)

/**
 * Drives `FeedbackWorkObservation`s on one background daemon thread, never on
 * the Expo module queue (an observation can last up to the JS timeout).
 */
object FeedbackWorkObserver {
    private const val POLL_INTERVAL_MS = 500L

    private val executor: ScheduledExecutorService =
        Executors.newSingleThreadScheduledExecutor { runnable ->
            Thread(runnable, "FeedbackWorkObserver").apply { isDaemon = true }
        }

    fun observe(
        read: () -> FeedbackWorkSnapshot?,
        timeoutMs: Long,
        onResult: (FeedbackWorkResult) -> Unit,
    ) {
        executor.execute {
            // Monotonic: wall-clock changes cannot stretch or cut the timeout.
            val observation = FeedbackWorkObservation(read, timeoutMs) { SystemClock.elapsedRealtime() }
            step(observation, onResult)
        }
    }

    private fun step(observation: FeedbackWorkObservation, onResult: (FeedbackWorkResult) -> Unit) {
        val result = observation.poll()
        if (result != null) {
            onResult(result)
            return
        }
        executor.schedule({ step(observation, onResult) }, POLL_INTERVAL_MS, TimeUnit.MILLISECONDS)
    }
}
