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

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.IOException

/**
 * Station public keys as Ryve stores them on its claims: the 32-byte
 * Ed25519 public key in standard base64 without padding (43 characters).
 */
object StationPublicKeys {
    private const val PUBLIC_KEY_BYTES = 32
    private const val KEY_PAIR_BYTES = 64

    /**
     * The public key of a Conduit station key (`InproxyParameters.privateKey`:
     * the 32-byte seed followed by the 32-byte public key, unpadded base64),
     * or null when it is not exactly that.
     */
    fun fromConduitPrivateKey(privateKey: String?): String? {
        val bytes = Base64NoPad.decode(privateKey ?: return null) ?: return null
        if (bytes.size != KEY_PAIR_BYTES) return null
        return Base64NoPad.encode(bytes.copyOfRange(PUBLIC_KEY_BYTES, KEY_PAIR_BYTES))
    }

    /** True when [value] is one canonical public key in that encoding. */
    fun isPublicKey(value: String?): Boolean {
        val bytes = Base64NoPad.decode(value ?: return false) ?: return false
        return bytes.size == PUBLIC_KEY_BYTES
    }
}

/**
 * Standard-alphabet base64 without padding, canonical only (no padding, no
 * whitespace, zero trailing bits), so one key has exactly one spelling.
 * Pure Kotlin: `java.util.Base64` needs API 26 and `android.util.Base64` is
 * unavailable in JVM unit tests.
 */
internal object Base64NoPad {
    private const val ALPHABET =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"
    private val DECODE = IntArray(128) { -1 }.also { table ->
        ALPHABET.forEachIndexed { index, char -> table[char.code] = index }
    }

    fun encode(bytes: ByteArray): String {
        val out = StringBuilder((bytes.size * 4 + 2) / 3)
        var i = 0
        while (i + 3 <= bytes.size) {
            val n = (bytes[i].toInt() and 0xFF shl 16) or
                (bytes[i + 1].toInt() and 0xFF shl 8) or
                (bytes[i + 2].toInt() and 0xFF)
            out.append(ALPHABET[n shr 18 and 63])
            out.append(ALPHABET[n shr 12 and 63])
            out.append(ALPHABET[n shr 6 and 63])
            out.append(ALPHABET[n and 63])
            i += 3
        }
        when (bytes.size - i) {
            1 -> {
                val n = bytes[i].toInt() and 0xFF shl 16
                out.append(ALPHABET[n shr 18 and 63])
                out.append(ALPHABET[n shr 12 and 63])
            }
            2 -> {
                val n = (bytes[i].toInt() and 0xFF shl 16) or
                    (bytes[i + 1].toInt() and 0xFF shl 8)
                out.append(ALPHABET[n shr 18 and 63])
                out.append(ALPHABET[n shr 12 and 63])
                out.append(ALPHABET[n shr 6 and 63])
            }
        }
        return out.toString()
    }

    fun decode(text: String): ByteArray? {
        if (text.length % 4 == 1) return null
        val out = ByteArray(text.length * 3 / 4)
        var buffer = 0
        var bits = 0
        var index = 0
        for (char in text) {
            val value = if (char.code < 128) DECODE[char.code] else -1
            if (value < 0) return null
            buffer = (buffer shl 6) or value
            bits += 6
            if (bits >= 8) {
                bits -= 8
                out[index++] = (buffer shr bits and 0xFF).toByte()
            }
        }
        // Leftover bits must be zero for a canonical encoding.
        if (buffer and ((1 shl bits) - 1) != 0) return null
        return out
    }
}

/** Where a station runs, as `fetchStationPublicKeys` reports it. */
enum class StationKeySource(val wire: String) {
    LOCAL("local"),
    HOSTED("hosted"),
}

/** One station key reported by `fetchStationPublicKeys`. */
data class StationKey(val publicKey: String, val source: StationKeySource)

/** What the last claim status report says about one station. */
enum class StationClaimState {
    CLAIMED,
    UNCLAIMED,
    UNKNOWN,
}

/**
 * The last accepted `reportClaimStatus` report: the keys Ryve checked, the
 * subset claimed by the account signed in to Ryve, and when it arrived.
 */
data class ClaimStatusReport(
    val checked: List<String>,
    val claimed: List<String>,
    val receivedAt: Long,
) {
    /**
     * Claimed when listed in `claimed`, unclaimed when checked but not
     * claimed, unknown otherwise (for example a station key that changed
     * since the report).
     */
    fun stateOf(publicKey: String): StationClaimState = when (publicKey) {
        in claimed -> StationClaimState.CLAIMED
        in checked -> StationClaimState.UNCLAIMED
        else -> StationClaimState.UNKNOWN
    }

    fun toJson(): JSONObject = JSONObject()
        .put("schema", ClaimStatusReports.SCHEMA)
        .put("checked", JSONArray(checked))
        .put("claimed", JSONArray(claimed))
        .put("receivedAt", receivedAt)
}

/** Validation for claim status reports (`reportClaimStatus`) and stored copies. */
object ClaimStatusReports {
    const val SCHEMA = 1

    /** Longest report accepted, in characters. */
    const val MAX_REPORT_CHARS = 16 * 1024

    /** Most keys accepted in `checked` (and so in `claimed`). */
    const val MAX_KEYS = 64

    /**
     * Deepest object/array nesting accepted anywhere in a report, unknown
     * fields included (a report itself needs 2).
     */
    const val MAX_NESTING = 8

    sealed class Result {
        data class Accepted(val report: ClaimStatusReport) : Result()

        /** A schema version this build does not read; nothing changes. */
        data class UnknownSchema(val schema: Any?) : Result()

        /** Malformed; nothing changes. */
        data class Rejected(val reason: String) : Result()
    }

    /**
     * Parses `{"schema":1,"checked":[...],"claimed":[...]}` as strict JSON
     * ([StrictJson]: no comments, single quotes or unquoted names; at most
     * [MAX_NESTING] levels anywhere). Unknown fields are ignored. Every key
     * must be a canonical station public key, `claimed` must be a subset of
     * `checked`, and each list holds at most [MAX_KEYS] keys. Duplicates
     * are dropped.
     */
    fun parse(json: String?, receivedAt: Long): Result {
        val root = when (val read = readObject(json)) {
            is Read.Ok -> read.fields
            is Read.Failed -> return Result.Rejected(read.reason)
        }
        return fromFields(root, receivedAt)
    }

    /** A stored report (`ClaimStatusReport.toJson`), or null when unreadable. */
    fun parseStored(json: String?): ClaimStatusReport? {
        val root = (readObject(json) as? Read.Ok)?.fields ?: return null
        val receivedAt = (root["receivedAt"] as? StrictJson.Value.Num)
            ?.raw
            ?.takeIf { INTEGER.matches(it) }
            ?.toLongOrNull()
            ?: return null
        return (fromFields(root, receivedAt) as? Result.Accepted)?.report
    }

    /** Distinct canonical public keys, at most [MAX_KEYS], else null. */
    internal fun keyList(value: StrictJson.Value?): List<String>? {
        val array = value as? StrictJson.Value.Arr ?: return null
        if (array.items.size > MAX_KEYS) return null
        val keys = LinkedHashSet<String>()
        for (item in array.items) {
            val key = (item as? StrictJson.Value.Str)?.value ?: return null
            if (!StationPublicKeys.isPublicKey(key)) return null
            keys.add(key)
        }
        return keys.toList()
    }

    /** The top-level fields of a strict JSON object, size and depth bounded. */
    internal fun readObject(json: String?): Read {
        if (json == null) return Read.Failed("missing report")
        if (json.length > MAX_REPORT_CHARS) return Read.Failed("report too long")
        val root = try {
            StrictJson.parse(json, MAX_NESTING)
        } catch (failure: StrictJson.Failure) {
            return Read.Failed(
                if (failure.tooDeep) "report nested too deeply" else "report is not strict JSON",
            )
        }
        val fields = (root as? StrictJson.Value.Obj)?.fields
            ?: return Read.Failed("report is not a JSON object")
        return Read.Ok(fields)
    }

    internal sealed class Read {
        data class Ok(val fields: Map<String, StrictJson.Value>) : Read()
        data class Failed(val reason: String) : Read()
    }

    private val INTEGER = Regex("-?(0|[1-9][0-9]*)")

    private fun fromFields(root: Map<String, StrictJson.Value>, receivedAt: Long): Result {
        val schema = root["schema"] as? StrictJson.Value.Num
            ?: return Result.Rejected("missing schema")
        if (schema.raw != SCHEMA.toString()) return Result.UnknownSchema(schema.raw)
        val checked = keyList(root["checked"])
            ?: return Result.Rejected("invalid checked list")
        val claimed = keyList(root["claimed"])
            ?: return Result.Rejected("invalid claimed list")
        if (!checked.containsAll(claimed)) {
            return Result.Rejected("claimed key not in checked")
        }
        return Result.Accepted(ClaimStatusReport(checked, claimed, receivedAt))
    }
}

/**
 * Persists the last accepted claim status report and the Cloud station keys
 * the app last published (`setHostedStationPublicKeys`), as JSON files in
 * the app's files directory. Reads tolerate missing or corrupt files.
 */
class ClaimStatusStore(
    private val directory: File,
    private val writeJson: (File, JSONObject) -> Unit,
) {
    companion object {
        private const val REPORT_FILE = "ryve_claim_status.json"
        private const val HOSTED_KEYS_FILE = "hosted_station_public_keys.json"
    }

    private val lock = Any()

    fun readReport(): ClaimStatusReport? = synchronized(lock) {
        ClaimStatusReports.parseStored(readText(File(directory, REPORT_FILE)))
    }

    @Throws(IOException::class)
    fun writeReport(report: ClaimStatusReport) = synchronized(lock) {
        writeJson(File(directory, REPORT_FILE), report.toJson())
    }

    /** The Cloud station keys last published, or empty. */
    fun readHostedKeys(): List<String> = synchronized(lock) {
        (ClaimStatusReports.readObject(readText(File(directory, HOSTED_KEYS_FILE)))
            as? ClaimStatusReports.Read.Ok)
            ?.let { ClaimStatusReports.keyList(it.fields["keys"]) }
            ?: emptyList()
    }

    @Throws(IOException::class)
    fun writeHostedKeys(keys: List<String>) = synchronized(lock) {
        writeJson(
            File(directory, HOSTED_KEYS_FILE),
            JSONObject().put("keys", JSONArray(keys)),
        )
    }

    private fun readText(file: File): String? {
        if (!file.exists()) return null
        return try {
            file.readText(Charsets.UTF_8)
        } catch (_: IOException) {
            null
        }
    }
}

/**
 * The claim status methods of `IConduitStateService`, independent of the
 * binder so they can be tested on the JVM. [authorize] runs first in every
 * IPC method and throws `SecurityException` for a caller it does not accept.
 */
class StationClaimIpc(
    private val authorize: (operation: String) -> Unit,
    private val localPrivateKey: () -> String?,
    private val store: ClaimStatusStore,
    private val now: () -> Long,
    private val onReport: (ClaimStatusReport) -> Unit,
    private val log: (String) -> Unit,
) {
    companion object {
        const val FETCH_STATION_PUBLIC_KEYS = "fetchStationPublicKeys"
        const val REPORT_CLAIM_STATUS = "reportClaimStatus"
    }

    /** `fetchStationPublicKeys()`. */
    fun fetchStationPublicKeys(): String {
        authorize(FETCH_STATION_PUBLIC_KEYS)
        return stationKeysJson(stationKeys())
    }

    /** `reportClaimStatus(statusJson)`. */
    fun reportClaimStatus(statusJson: String?) {
        authorize(REPORT_CLAIM_STATUS)
        acceptReport(statusJson)
    }

    /**
     * Validates, persists and publishes one report; anything else is logged
     * and ignored. Returns whether the report was accepted.
     */
    fun acceptReport(statusJson: String?): Boolean {
        return when (val result = ClaimStatusReports.parse(statusJson, now())) {
            is ClaimStatusReports.Result.Accepted -> {
                try {
                    store.writeReport(result.report)
                } catch (error: IOException) {
                    log("Claim status not saved: ${error.message}")
                    return false
                }
                log(
                    "Claim status accepted: checked=${result.report.checked.size} " +
                        "claimed=${result.report.claimed.size}",
                )
                onReport(result.report)
                true
            }
            is ClaimStatusReports.Result.UnknownSchema -> {
                log("Claim status ignored: unknown schema ${result.schema}")
                false
            }
            is ClaimStatusReports.Result.Rejected -> {
                log("Claim status ignored: ${result.reason}")
                false
            }
        }
    }

    /** This phone's station first (when its key is set), then Cloud stations. */
    fun stationKeys(): List<StationKey> {
        val keys = mutableListOf<StationKey>()
        StationPublicKeys.fromConduitPrivateKey(localPrivateKey())?.let {
            keys.add(StationKey(it, StationKeySource.LOCAL))
        }
        store.readHostedKeys().forEach { key ->
            if (keys.none { it.publicKey == key }) {
                keys.add(StationKey(key, StationKeySource.HOSTED))
            }
        }
        return keys
    }

    private fun stationKeysJson(keys: List<StationKey>): String {
        val array = JSONArray()
        keys.forEach { key ->
            array.put(
                JSONObject()
                    .put("publicKey", key.publicKey)
                    .put("source", key.source.wire),
            )
        }
        return JSONObject()
            .put("schema", ClaimStatusReports.SCHEMA)
            .put("keys", array)
            .toString()
    }
}

/**
 * In-process listeners for accepted claim status reports (the native
 * module forwards them to JS as `ryveClaimStatus` events).
 */
object ClaimStatusEvents {
    private val listeners = LinkedHashSet<(ClaimStatusReport) -> Unit>()

    fun addListener(listener: (ClaimStatusReport) -> Unit) {
        synchronized(listeners) { listeners.add(listener) }
    }

    fun removeListener(listener: (ClaimStatusReport) -> Unit) {
        synchronized(listeners) { listeners.remove(listener) }
    }

    fun publish(report: ClaimStatusReport) {
        val snapshot = synchronized(listeners) { listeners.toList() }
        snapshot.forEach { it(report) }
    }
}
