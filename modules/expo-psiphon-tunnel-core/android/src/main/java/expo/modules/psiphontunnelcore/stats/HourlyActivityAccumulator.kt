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
import java.util.concurrent.TimeUnit

internal data class HourlyActivityPeriodSnapshot(
    val totalBytesUp: Long,
    val totalBytesDown: Long,
    val bytesUpSeries: List<Double>,
    val bytesDownSeries: List<Double>,
    val announcingWorkersSeries: List<Int>,
    val connectingClientsSeries: List<Int>,
    val connectedClientsSeries: List<Int>,
    /** Seconds the station was running in each hour (see `ingest`). */
    val runningSeries: List<Int>,
)

internal data class HourlyActivityBucket(
    val hourStartMs: Long,
    var bytesUp: Long,
    var bytesDown: Long,
    var announcingWorkers: Int,
    var connectingClients: Int,
    var connectedClients: Int,
    var runningSeconds: Int = 0,
)

/**
 * Wall-clock-hour activity history (the Dashboard's 48h/7d/30d series),
 * persisted as JSON so it survives service restarts and reboots.
 *
 * Bytes are summed and gauges keep their hourly peak. `runningSeconds`
 * counts the once-a-second ticks while the station was running, so an
 * hour in which a running station was idle (no clients, no bytes, no
 * announcement in flight) is still known to be covered: tunnel-core skips
 * activity callbacks when nothing changes, so idle hours otherwise look
 * exactly like hours the station was off.
 */
internal class HourlyActivityAccumulator(
    private val maxHours: Int = ProxyActivityStats.MAX_BUCKETS_3600000MS,
) {
    private val buckets = mutableListOf<HourlyActivityBucket>()

    fun ingest(
        bytesUp: Long,
        bytesDown: Long,
        announcingWorkers: Int,
        connectingClients: Int,
        connectedClients: Int,
        timestampMs: Long,
        runningSeconds: Int = 0,
    ) {
        val bucket = ensureBucket(hourStartMs(timestampMs))
        bucket.bytesUp += maxOf(0L, bytesUp)
        bucket.bytesDown += maxOf(0L, bytesDown)
        bucket.announcingWorkers = maxOf(bucket.announcingWorkers, announcingWorkers)
        bucket.connectingClients = maxOf(bucket.connectingClients, connectingClients)
        bucket.connectedClients = maxOf(bucket.connectedClients, connectedClients)
        bucket.runningSeconds += maxOf(0, runningSeconds)
    }

    fun toPeriodSnapshot(
        hours: Int = maxHours,
        nowMs: Long = System.currentTimeMillis(),
    ): HourlyActivityPeriodSnapshot? {
        if (hours <= 0 || buckets.isEmpty()) {
            return null
        }

        val hourMs = TimeUnit.HOURS.toMillis(1)
        val latestHourStartMs = hourStartMs(nowMs)
        val firstHourStartMs = latestHourStartMs - (hours - 1) * hourMs
        val bucketsByHour = buckets.associateBy { bucket -> bucket.hourStartMs }
        val bytesUpSeries = ArrayList<Double>(hours)
        val bytesDownSeries = ArrayList<Double>(hours)
        val announcingWorkersSeries = ArrayList<Int>(hours)
        val connectingClientsSeries = ArrayList<Int>(hours)
        val connectedClientsSeries = ArrayList<Int>(hours)
        val runningSeries = ArrayList<Int>(hours)
        var totalBytesUp = 0L
        var totalBytesDown = 0L

        for (index in 0 until hours) {
            val bucket = bucketsByHour[firstHourStartMs + index * hourMs]
            if (bucket == null) {
                bytesUpSeries.add(0.0)
                bytesDownSeries.add(0.0)
                announcingWorkersSeries.add(0)
                connectingClientsSeries.add(0)
                connectedClientsSeries.add(0)
                runningSeries.add(0)
            } else {
                totalBytesUp += bucket.bytesUp
                totalBytesDown += bucket.bytesDown
                bytesUpSeries.add(bucket.bytesUp.toDouble())
                bytesDownSeries.add(bucket.bytesDown.toDouble())
                announcingWorkersSeries.add(bucket.announcingWorkers)
                connectingClientsSeries.add(bucket.connectingClients)
                connectedClientsSeries.add(bucket.connectedClients)
                runningSeries.add(bucket.runningSeconds)
            }
        }

        return HourlyActivityPeriodSnapshot(
            totalBytesUp = totalBytesUp,
            totalBytesDown = totalBytesDown,
            bytesUpSeries = bytesUpSeries,
            bytesDownSeries = bytesDownSeries,
            announcingWorkersSeries = announcingWorkersSeries,
            connectingClientsSeries = connectingClientsSeries,
            connectedClientsSeries = connectedClientsSeries,
            runningSeries = runningSeries,
        )
    }

    fun toPersistedJson(): JSONObject {
        val bucketsJson = JSONArray()
        for (bucket in buckets) {
            bucketsJson.put(
                JSONObject()
                    .put("hourStartMs", bucket.hourStartMs)
                    .put("bytesUp", bucket.bytesUp)
                    .put("bytesDown", bucket.bytesDown)
                    .put("announcingWorkers", bucket.announcingWorkers)
                    .put("connectingClients", bucket.connectingClients)
                    .put("connectedClients", bucket.connectedClients)
                    .put("runningSeconds", bucket.runningSeconds),
            )
        }
        return JSONObject().put("buckets", bucketsJson)
    }

    /**
     * Restores `toPersistedJson` output. Hours persisted before running
     * coverage was recorded have no `runningSeconds` and restore as 0.
     */
    fun restoreFromPersistedJson(json: JSONObject?) {
        buckets.clear()
        val bucketsJson = json?.optJSONArray("buckets") ?: JSONArray()
        for (index in 0 until bucketsJson.length()) {
            val bucketJson = bucketsJson.optJSONObject(index) ?: continue
            val hourStartMs = bucketJson.optLong("hourStartMs", Long.MIN_VALUE)
            if (hourStartMs == Long.MIN_VALUE) {
                continue
            }
            buckets.add(
                HourlyActivityBucket(
                    hourStartMs = hourStartMs,
                    bytesUp = maxOf(0L, bucketJson.optLong("bytesUp", 0L)),
                    bytesDown = maxOf(0L, bucketJson.optLong("bytesDown", 0L)),
                    announcingWorkers = maxOf(0, bucketJson.optInt("announcingWorkers", 0)),
                    connectingClients = maxOf(0, bucketJson.optInt("connectingClients", 0)),
                    connectedClients = maxOf(0, bucketJson.optInt("connectedClients", 0)),
                    runningSeconds = maxOf(0, bucketJson.optInt("runningSeconds", 0)),
                ),
            )
        }
        buckets.sortBy { bucket -> bucket.hourStartMs }
        pruneOldBuckets()
    }

    fun restoreFromProxyActivityStats(source: ProxyActivityStats, nowMs: Long) {
        val bytesUpSeries = source.getBytesUpSeries(
            ProxyActivityStats.BUCKET_COLLECTION_3600000MS,
        )
        val bytesDownSeries = source.getBytesDownSeries(
            ProxyActivityStats.BUCKET_COLLECTION_3600000MS,
        )
        val announcingWorkersSeries = source.getAnnouncingWorkersSeries(
            ProxyActivityStats.BUCKET_COLLECTION_3600000MS,
        )
        val connectingClientsSeries = source.getConnectingClientsSeries(
            ProxyActivityStats.BUCKET_COLLECTION_3600000MS,
        )
        val connectedClientsSeries = source.getConnectedClientsSeries(
            ProxyActivityStats.BUCKET_COLLECTION_3600000MS,
        )
        val size = listOf(
            bytesUpSeries.size,
            bytesDownSeries.size,
            announcingWorkersSeries.size,
            connectingClientsSeries.size,
            connectedClientsSeries.size,
            maxHours,
        ).minOrNull() ?: return
        if (size <= 0) {
            return
        }

        buckets.clear()
        val hourMs = TimeUnit.HOURS.toMillis(1)
        val firstHourStartMs = hourStartMs(nowMs) - (size - 1) * hourMs
        for (index in 0 until size) {
            val bytesUp = maxOf(0L, bytesUpSeries[index])
            val bytesDown = maxOf(0L, bytesDownSeries[index])
            val announcingWorkers = maxOf(0, announcingWorkersSeries[index].toInt())
            val connectingClients = maxOf(0, connectingClientsSeries[index].toInt())
            val connectedClients = maxOf(0, connectedClientsSeries[index].toInt())
            if (
                bytesUp == 0L &&
                    bytesDown == 0L &&
                    announcingWorkers == 0 &&
                    connectingClients == 0 &&
                    connectedClients == 0
            ) {
                continue
            }
            buckets.add(
                HourlyActivityBucket(
                    hourStartMs = firstHourStartMs + index * hourMs,
                    bytesUp = bytesUp,
                    bytesDown = bytesDown,
                    announcingWorkers = announcingWorkers,
                    connectingClients = connectingClients,
                    connectedClients = connectedClients,
                ),
            )
        }
        pruneOldBuckets()
    }

    private fun ensureBucket(hourStartMs: Long): HourlyActivityBucket {
        val latest = buckets.lastOrNull()
        if (latest != null && latest.hourStartMs == hourStartMs) {
            return latest
        }

        buckets.firstOrNull { bucket -> bucket.hourStartMs == hourStartMs }?.let {
            return it
        }

        val created = HourlyActivityBucket(
            hourStartMs = hourStartMs,
            bytesUp = 0,
            bytesDown = 0,
            announcingWorkers = 0,
            connectingClients = 0,
            connectedClients = 0,
        )
        buckets.add(created)
        buckets.sortBy { bucket -> bucket.hourStartMs }
        pruneOldBuckets()
        return created
    }

    private fun pruneOldBuckets() {
        while (buckets.size > maxHours) {
            buckets.removeAt(0)
        }
    }

    private fun hourStartMs(timestampMs: Long): Long {
        val hourMs = TimeUnit.HOURS.toMillis(1)
        return timestampMs - (timestampMs % hourMs)
    }
}
