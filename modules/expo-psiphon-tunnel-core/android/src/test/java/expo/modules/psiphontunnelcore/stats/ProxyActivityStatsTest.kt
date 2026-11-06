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
import org.junit.Test

class ProxyActivityStatsTest {
    private var nowMs = 1_000_000L
    private val stats = ProxyActivityStats { nowMs }
    private val perSecond = ProxyActivityStats.BUCKET_COLLECTION_1000MS
    private val hourly = ProxyActivityStats.BUCKET_COLLECTION_3600000MS

    /** The service's once-a-second tick while running: held gauges, no bytes. */
    private fun tick(announcing: Int = 0) =
        stats.add(0, 0, announcing, 0, 0, runningTicks = 1)

    private fun newest(series: List<Long>, count: Int) = series.takeLast(count)

    @Test fun eachRunningSecondIsCountedInItsOwnBucket() {
        repeat(3) {
            tick()
            nowMs += 1000
        }
        nowMs -= 1000
        val running = stats.getRunningSeries(perSecond)
        assertEquals(ProxyActivityStats.MAX_BUCKETS_1000MS, running.size)
        assertEquals(listOf(0L, 1L, 1L, 1L), newest(running, 4))
        // Idle: nothing else was reported.
        assertEquals(List(4) { 0L }, newest(stats.getAnnouncingWorkersSeries(perSecond), 4))
    }

    @Test fun activityCallbacksDoNotCountAsRunningTime() {
        stats.add(10, 20, 1, 0, 1)
        assertEquals(0L, stats.getRunningSeries(perSecond).last())
        assertEquals(10L, stats.getBytesUpSeries(perSecond).last())
    }

    @Test fun twoTicksInOneSecondSum() {
        tick()
        nowMs += 600
        tick()
        assertEquals(2L, stats.getRunningSeries(perSecond).last())
    }

    @Test fun rolloverLeavesTheSecondsWithoutATickAtZero() {
        tick()
        nowMs += 1000
        tick()
        // Stopped (no ticks) for three seconds, then running again.
        nowMs += 4000
        tick()
        assertEquals(
            listOf(1L, 1L, 0L, 0L, 0L, 1L),
            newest(stats.getRunningSeries(perSecond), 6),
        )
        // Reading later shifts the series without adding running time.
        nowMs += 2000
        assertEquals(
            listOf(1L, 1L, 0L, 0L, 0L, 1L, 0L, 0L),
            newest(stats.getRunningSeries(perSecond), 8),
        )
    }

    @Test fun aGapLongerThanTheWindowResetsEveryBucket() {
        repeat(5) {
            tick(announcing = 1)
            nowMs += 1000
        }
        nowMs += ProxyActivityStats.MAX_BUCKETS_1000MS * 1000L
        assertEquals(
            List(ProxyActivityStats.MAX_BUCKETS_1000MS) { 0L },
            stats.getRunningSeries(perSecond),
        )
        tick()
        val running = stats.getRunningSeries(perSecond)
        assertEquals(1L, running.last())
        assertEquals(1L, running.sum())
        assertEquals(0L, stats.getAnnouncingWorkersSeries(perSecond).sum())
    }

    @Test fun hourlyBucketsSumRunningSeconds() {
        repeat(90) {
            tick()
            nowMs += 1000
        }
        nowMs -= 1000
        val running = stats.getRunningSeries(hourly)
        assertEquals(ProxyActivityStats.MAX_BUCKETS_3600000MS, running.size)
        assertEquals(90L, running.sum())
    }
}
