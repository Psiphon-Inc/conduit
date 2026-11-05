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

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

class ActivityTickGateTest {
    private val lock = Any()
    private val gate = ActivityTickGate(lock)
    private var nowMs = 1_000_000L
    private val stats = ProxyActivityStats { nowMs }
    private val hourly = HourlyActivityAccumulator(maxHours = 1)
    private val hourStartMs = 1_793_019_600_000L

    /** What the service's tick records: one running second, idle gauges. */
    private fun recordTick(token: Long) = gate.recordIfCurrent(token) {
        stats.add(0, 0, 0, 0, 0, runningTicks = 1)
        hourly.ingest(0, 0, 0, 0, 0, hourStartMs, runningSeconds = 1)
        true
    }

    private fun runningSeconds() =
        stats.getRunningSeries(ProxyActivityStats.BUCKET_COLLECTION_1000MS).sum()

    private fun runningHour() =
        hourly.toPeriodSnapshot(hours = 1, nowMs = hourStartMs)?.runningSeries?.sum() ?: 0

    @Test fun aTickOfTheOpenGenerationRecords() {
        val token = gate.open()
        assertEquals(true, recordTick(token))
        assertEquals(1L, runningSeconds())
        assertEquals(1, runningHour())
    }

    /**
     * The race: a tick passed its "is running" check, then stop took the
     * stats lock and closed the generation before the tick could record.
     * The tick must not count a second (or hour) the station was off.
     */
    @Test fun aTickRacingStopRecordsNothing() {
        val token = gate.open()
        val tickStarted = CountDownLatch(1)
        var recorded: Boolean? = true
        lateinit var tick: Thread
        synchronized(lock) {
            // Stop holds the stats lock (as `stopInproxy` does) …
            tick = thread {
                tickStarted.countDown()
                // … while the emitter's tick, already past `isRunning`,
                // waits for that lock.
                recorded = recordTick(token)
            }
            tickStarted.await(5, TimeUnit.SECONDS)
            // Let the tick reach the lock before stop closes the gate.
            while (tick.state != Thread.State.BLOCKED && tick.isAlive) Thread.yield()
            gate.close()
        }
        tick.join(5_000)
        assertNull(recorded)
        assertEquals(0L, runningSeconds())
        assertEquals(0, runningHour())
    }

    @Test fun aTickAfterStopRecordsNothing() {
        val token = gate.open()
        gate.close()
        assertNull(recordTick(token))
        assertEquals(0L, runningSeconds())
    }

    @Test fun anEarlierEmitterTickIsStaleAfterARestart() {
        val first = gate.open()
        gate.close()
        val second = gate.open()
        assertNull(recordTick(first))
        assertEquals(true, recordTick(second))
        assertEquals(1L, runningSeconds())
    }
}
