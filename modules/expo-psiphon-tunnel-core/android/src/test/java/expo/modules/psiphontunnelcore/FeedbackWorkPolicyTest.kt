package expo.modules.psiphontunnelcore

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FeedbackWorkPolicyTest {
    private fun snapshot(state: FeedbackWorkState, attempts: Int = 0, id: String = "work-A") =
        FeedbackWorkSnapshot(id, state, attempts)

    @Test fun attachesToRunningOrFirstAttemptWorkAndReplacesBackoffOrFinishedWork() {
        assertEquals(FeedbackScheduleDecision.Enqueue, FeedbackWorkPolicy.scheduleDecision(emptyList()))
        assertEquals(
            FeedbackScheduleDecision.Attach("work-A"),
            FeedbackWorkPolicy.scheduleDecision(listOf(snapshot(FeedbackWorkState.RUNNING, attempts = 1))),
        )
        assertEquals(
            FeedbackScheduleDecision.Attach("work-A"),
            FeedbackWorkPolicy.scheduleDecision(listOf(snapshot(FeedbackWorkState.ENQUEUED))),
        )
        // A failed attempt waiting out backoff: a user retry enqueues a fresh request.
        assertEquals(
            FeedbackScheduleDecision.Enqueue,
            FeedbackWorkPolicy.scheduleDecision(listOf(snapshot(FeedbackWorkState.ENQUEUED, attempts = 1))),
        )
        for (finished in listOf(FeedbackWorkState.SUCCEEDED, FeedbackWorkState.FAILED, FeedbackWorkState.CANCELLED)) {
            assertEquals(FeedbackScheduleDecision.Enqueue, FeedbackWorkPolicy.scheduleDecision(listOf(snapshot(finished))))
        }
        assertEquals(
            FeedbackScheduleDecision.Attach("work-B"),
            FeedbackWorkPolicy.scheduleDecision(
                listOf(snapshot(FeedbackWorkState.CANCELLED), snapshot(FeedbackWorkState.RUNNING, 1, "work-B")),
            ),
        )
    }

    @Test fun namesOnlyABackoffRequestAsReplaced() {
        assertNull(FeedbackWorkPolicy.backoffRequest(emptyList()))
        assertNull(
            FeedbackWorkPolicy.backoffRequest(
                listOf(snapshot(FeedbackWorkState.SUCCEEDED, 1), snapshot(FeedbackWorkState.CANCELLED, 2)),
            ),
        )
        assertNull(FeedbackWorkPolicy.backoffRequest(listOf(snapshot(FeedbackWorkState.ENQUEUED))))
        assertEquals(
            snapshot(FeedbackWorkState.ENQUEUED, 2, "work-B"),
            FeedbackWorkPolicy.backoffRequest(
                listOf(snapshot(FeedbackWorkState.FAILED, 11), snapshot(FeedbackWorkState.ENQUEUED, 2, "work-B")),
            ),
        )
    }

    @Test fun onlyWorkerSuccessIsSucceeded() {
        assertEquals(FeedbackWorkResult.SUCCEEDED, FeedbackWorkPolicy.outcome(snapshot(FeedbackWorkState.SUCCEEDED, 1), 0, true))
        assertEquals(FeedbackWorkResult.FAILED, FeedbackWorkPolicy.outcome(snapshot(FeedbackWorkState.FAILED, 11), 0, true))
        assertEquals(FeedbackWorkResult.FAILED, FeedbackWorkPolicy.outcome(snapshot(FeedbackWorkState.CANCELLED), 0, false))
        assertEquals(FeedbackWorkResult.UNKNOWN, FeedbackWorkPolicy.outcome(null, 0, false))
        // Waiting for a network or running: keep observing.
        assertNull(FeedbackWorkPolicy.outcome(snapshot(FeedbackWorkState.ENQUEUED), 0, false))
        assertNull(FeedbackWorkPolicy.outcome(snapshot(FeedbackWorkState.RUNNING, 1), 0, true))
        // Back to ENQUEUED after a run (seen, or inferred from the attempt count) is a retry.
        assertEquals(FeedbackWorkResult.RETRYING, FeedbackWorkPolicy.outcome(snapshot(FeedbackWorkState.ENQUEUED, 1), 1, true))
        assertEquals(FeedbackWorkResult.RETRYING, FeedbackWorkPolicy.outcome(snapshot(FeedbackWorkState.ENQUEUED, 2), 1, false))
    }

    @Test fun observationSettlesOnTerminalStateOrTimesOutAsPending() {
        var now = 1_000L
        val states = ArrayDeque(
            listOf(
                snapshot(FeedbackWorkState.ENQUEUED),
                snapshot(FeedbackWorkState.RUNNING, 1),
                snapshot(FeedbackWorkState.SUCCEEDED, 1),
            ),
        )
        val succeeding = FeedbackWorkObservation({ states.removeFirst() }, 60_000L) { now }
        assertNull(succeeding.poll())
        now += 500
        assertNull(succeeding.poll())
        now += 500
        assertEquals(FeedbackWorkResult.SUCCEEDED, succeeding.poll())

        val retried = ArrayDeque(listOf(snapshot(FeedbackWorkState.RUNNING, 1), snapshot(FeedbackWorkState.ENQUEUED, 1)))
        val retrying = FeedbackWorkObservation({ retried.removeFirst() }, 60_000L) { now }
        assertNull(retrying.poll())
        assertEquals(FeedbackWorkResult.RETRYING, retrying.poll())

        val start = now
        val offline = FeedbackWorkObservation({ snapshot(FeedbackWorkState.ENQUEUED) }, 2_000L) { now }
        assertNull(offline.poll())
        now = start + 1_999
        assertNull(offline.poll())
        now = start + 2_000
        assertEquals(FeedbackWorkResult.PENDING, offline.poll())

        val unreadable = FeedbackWorkObservation({ throw IllegalStateException("database closed") }, 2_000L) { now }
        assertEquals(FeedbackWorkResult.UNKNOWN, unreadable.poll())
    }

    @Test fun clampsTimeoutsAndKeepsTheWireContract() {
        assertEquals(0L, FeedbackWorkPolicy.clampTimeout(-1.0))
        assertEquals(0L, FeedbackWorkPolicy.clampTimeout(Double.NaN))
        assertEquals(60_000L, FeedbackWorkPolicy.clampTimeout(60_000.0))
        assertEquals(FeedbackWorkPolicy.MAX_OBSERVATION_MS, FeedbackWorkPolicy.clampTimeout(1e12))
        assertEquals(
            listOf("succeeded", "failed", "retrying", "pending", "unknown"),
            FeedbackWorkResult.values().map { it.wire },
        )
    }
}
