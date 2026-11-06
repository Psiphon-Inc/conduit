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

package expo.modules.psiphontunnelcore.stats

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HourlyActivityAccumulatorTest {
    private val hourMs = 3_600_000L
    // 2026-10-26T13:00:00Z
    private val hour = 1_793_019_600_000L

    /** An idle tick: running, nothing announcing, no clients, no bytes. */
    private fun HourlyActivityAccumulator.idleTick(timestampMs: Long) =
        ingest(0, 0, 0, 0, 0, timestampMs, runningSeconds = 1)

    @Test fun idleRunningHoursAreCoveredButAllZero() {
        val accumulator = HourlyActivityAccumulator(maxHours = 4)
        // Two hours ago: running and idle for three seconds.
        for (second in 0 until 3) accumulator.idleTick(hour - 2 * hourMs + second * 1000)
        // Now: one activity callback (bytes, never a running tick) and one tick.
        accumulator.ingest(10, 20, 1, 0, 2, hour + 5_000)
        accumulator.idleTick(hour + 6_000)

        val snapshot = accumulator.toPeriodSnapshot(hours = 4, nowMs = hour + 30_000)!!
        assertEquals(listOf(0, 3, 0, 1), snapshot.runningSeries)
        assertEquals(listOf(0.0, 0.0, 0.0, 10.0), snapshot.bytesUpSeries)
        assertEquals(listOf(0, 0, 0, 2), snapshot.connectedClientsSeries)
        assertEquals(listOf(0, 0, 0, 1), snapshot.announcingWorkersSeries)
    }

    @Test fun activityCallbacksAloneDoNotCountAsRunningTime() {
        val accumulator = HourlyActivityAccumulator(maxHours = 2)
        accumulator.ingest(1, 1, 1, 1, 1, hour)
        val snapshot = accumulator.toPeriodSnapshot(hours = 2, nowMs = hour)!!
        assertEquals(listOf(0, 0), snapshot.runningSeries)
    }

    @Test fun runningSecondsSurvivePersistence() {
        val accumulator = HourlyActivityAccumulator(maxHours = 2)
        for (second in 0 until 5) accumulator.idleTick(hour + second * 1000)
        val restored = HourlyActivityAccumulator(maxHours = 2)
        restored.restoreFromPersistedJson(JSONObject(accumulator.toPersistedJson().toString()))
        assertEquals(
            listOf(0, 5),
            restored.toPeriodSnapshot(hours = 2, nowMs = hour)!!.runningSeries,
        )
    }

    @Test fun hoursPersistedWithoutRunningCoverageRestoreAsZero() {
        val legacy = JSONObject().put(
            "buckets",
            JSONArray().put(
                JSONObject()
                    .put("hourStartMs", hour)
                    .put("bytesUp", 7)
                    .put("bytesDown", 0)
                    .put("announcingWorkers", 1)
                    .put("connectingClients", 0)
                    .put("connectedClients", 0),
            ),
        )
        val restored = HourlyActivityAccumulator(maxHours = 1)
        restored.restoreFromPersistedJson(legacy)
        val snapshot = restored.toPeriodSnapshot(hours = 1, nowMs = hour)!!
        assertEquals(listOf(0), snapshot.runningSeries)
        assertEquals(listOf(7.0), snapshot.bytesUpSeries)
    }

    @Test fun noHistoryHasNoSnapshot() {
        assertNull(HourlyActivityAccumulator().toPeriodSnapshot(nowMs = hour))
    }
}
