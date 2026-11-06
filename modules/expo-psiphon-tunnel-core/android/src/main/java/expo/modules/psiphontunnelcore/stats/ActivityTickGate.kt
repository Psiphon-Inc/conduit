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

/**
 * Decides, atomically with the stop transitions, whether a once-a-second
 * activity tick may still record. Each emitter start `open`s a new
 * generation and its ticks carry that token; a stop `close`s it under the
 * same `lock` the stats use. A tick that was already running when the
 * station stopped (an executor's `shutdownNow` does not stop a task in
 * progress), or a tick of an earlier emitter, finds its token stale and
 * records nothing, so a second or hour the station was off is never
 * counted as running.
 */
internal class ActivityTickGate(private val lock: Any) {
    private var nextToken = 0L
    private var activeToken = NO_TOKEN

    /** Starts a new generation and returns its token. */
    fun open(): Long = synchronized(lock) {
        nextToken += 1
        activeToken = nextToken
        activeToken
    }

    /** Ends the current generation: its pending ticks record nothing. */
    fun close() {
        synchronized(lock) { activeToken = NO_TOKEN }
    }

    /**
     * Runs `record` holding `lock` only if `token` is the open generation;
     * returns its result, or `null` for a stale tick.
     */
    fun <T> recordIfCurrent(token: Long, record: () -> T): T? = synchronized(lock) {
        if (token != NO_TOKEN && token == activeToken) record() else null
    }

    private companion object {
        const val NO_TOKEN = 0L
    }
}
