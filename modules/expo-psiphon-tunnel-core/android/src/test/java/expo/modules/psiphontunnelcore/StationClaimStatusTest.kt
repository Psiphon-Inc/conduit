package expo.modules.psiphontunnelcore

import org.json.JSONArray
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.file.Files

class StationClaimStatusTest {
    // Synthetic keys from fixed byte patterns; not real station keys.
    private fun publicKey(fill: Int) = Base64NoPad.encode(ByteArray(32) { fill.toByte() })
    private fun stationPrivateKey(seedFill: Int, publicFill: Int) =
        Base64NoPad.encode(ByteArray(32) { seedFill.toByte() } + ByteArray(32) { publicFill.toByte() })

    private val localA = publicKey(0x11)
    private val localB = publicKey(0x12)
    private val hostedA = publicKey(0x21)
    private val hostedB = publicKey(0x22)

    private lateinit var directory: File
    private var localKey: String? = stationPrivateKey(0x01, 0x11)
    private var trusted = true
    private val authorized = mutableListOf<String>()
    private val published = mutableListOf<ClaimStatusReport>()
    private var clock = 1_000L

    private fun store() = ClaimStatusStore(directory) { file, json -> file.writeText(json.toString()) }

    private fun ipc(store: ClaimStatusStore = store()) = StationClaimIpc(
        authorize = { operation ->
            authorized.add(operation)
            if (!trusted) throw SecurityException("Client is not authorized: $operation")
        },
        localPrivateKey = { localKey },
        store = store,
        now = { clock },
        onReport = { published.add(it) },
        log = {},
    )

    private fun report(checked: List<String>, claimed: List<String>, schema: Any = 1) =
        JSONObject()
            .put("schema", schema)
            .put("checked", JSONArray(checked))
            .put("claimed", JSONArray(claimed))
            .toString()

    @Before fun setUp() {
        directory = Files.createTempDirectory("claim-status").toFile()
    }

    @After fun tearDown() {
        directory.deleteRecursively()
    }

    @Test fun encodesPublicKeysAsRyveStoresThem() {
        assertEquals(localA, StationPublicKeys.fromConduitPrivateKey(stationPrivateKey(0x01, 0x11)))
        assertEquals(43, localA.length)
        assertTrue(StationPublicKeys.isPublicKey(localA))
        // Padded, URL-safe, wrong-length and non-canonical spellings are not keys.
        assertFalse(StationPublicKeys.isPublicKey("$localA="))
        assertFalse(StationPublicKeys.isPublicKey(publicKey(0xFB).replace('+', '-').replace('/', '_')))
        assertFalse(StationPublicKeys.isPublicKey(localA.dropLast(1)))
        assertFalse(StationPublicKeys.isPublicKey(localA.dropLast(1) + "R"))
        assertNull(StationPublicKeys.fromConduitPrivateKey(localA))
        assertNull(StationPublicKeys.fromConduitPrivateKey(""))
        assertNull(StationPublicKeys.fromConduitPrivateKey(null))
        val bytes = ByteArray(64) { it.toByte() }
        assertTrue(Base64NoPad.decode(Base64NoPad.encode(bytes))!!.contentEquals(bytes))
    }

    @Test fun bothMethodsRequireTheTrustedCaller() {
        val store = store()
        store.writeHostedKeys(listOf(hostedA))
        trusted = false
        val ipc = ipc(store)
        try {
            ipc.fetchStationPublicKeys()
            fail("Expected SecurityException")
        } catch (_: SecurityException) { }
        try {
            ipc.reportClaimStatus(report(listOf(localA), listOf(localA)))
            fail("Expected SecurityException")
        } catch (_: SecurityException) { }
        assertEquals(
            listOf(StationClaimIpc.FETCH_STATION_PUBLIC_KEYS, StationClaimIpc.REPORT_CLAIM_STATUS),
            authorized,
        )
        assertNull(store.readReport())
        assertTrue(published.isEmpty())

        trusted = true
        ipc.reportClaimStatus(report(listOf(localA), listOf(localA)))
        assertEquals(listOf(localA), store.readReport()?.claimed)
        assertEquals(1, published.size)
    }

    @Test fun fetchListsThisPhoneFirstThenCloudStations() {
        val store = store()
        store.writeHostedKeys(listOf(hostedA, localA, hostedB))
        assertEquals(
            """{"schema":1,"keys":[""" +
                """{"publicKey":"$localA","source":"local"},""" +
                """{"publicKey":"$hostedA","source":"hosted"},""" +
                """{"publicKey":"$hostedB","source":"hosted"}]}""",
            ipc(store).fetchStationPublicKeys(),
        )
        // No local key set yet (the station never started): Cloud stations only.
        localKey = null
        assertEquals(
            listOf(StationKey(hostedA, StationKeySource.HOSTED), StationKey(localA, StationKeySource.HOSTED), StationKey(hostedB, StationKeySource.HOSTED)),
            ipc(store).stationKeys(),
        )
        // Signed out: the app publishes an empty list.
        store.writeHostedKeys(emptyList())
        assertEquals("""{"schema":1,"keys":[]}""", ipc(store).fetchStationPublicKeys())
    }

    @Test fun acceptsWellFormedReportsAndIgnoresUnknownFields() {
        val json = JSONObject(report(listOf(localA, hostedA, localA), listOf(hostedA)))
            .put("future", JSONObject().put("x", 1))
            .toString()
        val result = ClaimStatusReports.parse(json, 42L)
        assertEquals(
            ClaimStatusReports.Result.Accepted(ClaimStatusReport(listOf(localA, hostedA), listOf(hostedA), 42L)),
            result,
        )
        assertTrue(ClaimStatusReports.parse(report(emptyList(), emptyList()), 0L) is ClaimStatusReports.Result.Accepted)
    }

    @Test fun ignoresUnknownSchemaVersions() {
        val ipc = ipc()
        assertFalse(ipc.acceptReport(report(listOf(localA), listOf(localA), schema = 2)))
        assertTrue(ClaimStatusReports.parse(report(listOf(localA), emptyList(), schema = 2), 0L) is ClaimStatusReports.Result.UnknownSchema)
        assertNull(store().readReport())
        assertTrue(published.isEmpty())
    }

    @Test fun rejectsMalformedReports() {
        val tooMany = (0 until ClaimStatusReports.MAX_KEYS + 1).map { publicKey(it) }
        val rejected = listOf(
            null,
            "",
            "[]",
            "not json",
            """{"checked":[],"claimed":[]}""",
            """{"schema":"1","checked":[],"claimed":[]}""",
            """{"schema":1,"claimed":[]}""",
            """{"schema":1,"checked":[]}""",
            """{"schema":1,"checked":"$localA","claimed":[]}""",
            """{"schema":1,"checked":[1],"claimed":[]}""",
            report(listOf("$localA="), emptyList()),
            report(listOf(localA.lowercase()), emptyList()),
            report(listOf(stationPrivateKey(1, 2)), emptyList()),
            // `claimed` must be a subset of `checked`.
            report(listOf(localA), listOf(hostedA)),
            report(tooMany, emptyList()),
            report(listOf(localA), listOf(localA)) + " ".repeat(ClaimStatusReports.MAX_REPORT_CHARS),
        )
        val ipc = ipc()
        rejected.forEach { json ->
            assertTrue("accepted: $json", ClaimStatusReports.parse(json, 0L) is ClaimStatusReports.Result.Rejected)
            assertFalse(ipc.acceptReport(json))
        }
        assertNull(store().readReport())
        assertTrue(published.isEmpty())
        val atCap = (0 until ClaimStatusReports.MAX_KEYS).map { publicKey(it) }
        assertTrue(ipc.acceptReport(report(atCap, atCap)))
    }

    private val deep = "report nested too deeply"
    private val notStrict = "report is not strict JSON"

    @Test fun rejectsDeepNestingAnywhere() {
        val valid = JSONObject(report(listOf(localA), listOf(localA)))
        fun withUnknown(depth: Int) = valid.toString().dropLast(1) +
            ""","future":""" + "[".repeat(depth) + "]".repeat(depth) + "}"
        // The report itself is depth 2; an unknown field may nest up to the limit.
        assertTrue(ClaimStatusReports.parse(withUnknown(ClaimStatusReports.MAX_NESTING - 1), 0L) is ClaimStatusReports.Result.Accepted)
        assertEquals(
            ClaimStatusReports.Result.Rejected(deep),
            ClaimStatusReports.parse(withUnknown(ClaimStatusReports.MAX_NESTING), 0L),
        )
        // Nesting up to the size cap, unbalanced, or as objects.
        listOf(
            "{\"schema\":1,\"x\":" + "[".repeat(8000) + "]".repeat(8000) + "}",
            "[".repeat(ClaimStatusReports.MAX_REPORT_CHARS),
            "{\"a\":".repeat(2000) + "1" + "}".repeat(2000),
        ).forEach { json ->
            assertTrue(json.length <= ClaimStatusReports.MAX_REPORT_CHARS)
            assertEquals(ClaimStatusReports.Result.Rejected(deep), ClaimStatusReports.parse(json, 0L))
        }
        // Brackets inside strings (escaped quotes included) do not nest.
        val inStrings = valid.toString().dropLast(1) +
            ""","s":"[[[[\"{{{{[[[[\\","t":["]]]"]}"""
        assertTrue(ClaimStatusReports.parse(inStrings, 0L) is ClaimStatusReports.Result.Accepted)
    }

    @Test fun acceptsOnlyStrictJson() {
        val keys = """"checked":["$localA"],"claimed":["$localA"]"""
        // Quotes inside non-JSON strings or comments must not hide nesting.
        val hidden = "[".repeat(12) + "]".repeat(12)
        val rejected = mapOf(
            """{"schema":1,$keys,"x":'"',"y":$hidden}""" to notStrict,
            """{"schema":1,$keys,"x":'a'}""" to notStrict,
            """{'schema':1,$keys}""" to notStrict,
            """{schema:1,$keys}""" to notStrict,
            """{"schema":1,$keys /* "*/,"y":$hidden}""" to notStrict,
            """{"schema":1,$keys // "
                ,"y":1}""" to notStrict,
            """{"schema":1,$keys # comment
                }""" to notStrict,
            """{"schema":1,$keys,}""" to notStrict,
            """{"schema":1,"checked":["$localA",],"claimed":[]}""" to notStrict,
            """{"schema":1,"schema":2,$keys}""" to notStrict,
            """{"schema":01,$keys}""" to notStrict,
            """{"schema":+1,$keys}""" to notStrict,
            """{"schema":1,$keys,"x":NaN}""" to notStrict,
            """{"schema":1,$keys,"x":True}""" to notStrict,
            """{"schema":1,$keys,"x":"\x41"}""" to notStrict,
            """{"schema":1,$keys,"x":"tab	inside"}""" to notStrict,
            """{"schema":1,$keys} trailing""" to notStrict,
            """{"schema":1,$keys}{}""" to notStrict,
            """{"schema":1,$keys""" to notStrict,
            "[]" to "report is not a JSON object",
            "\"text\"" to "report is not a JSON object",
        )
        rejected.forEach { (json, reason) ->
            assertEquals("input: $json", ClaimStatusReports.Result.Rejected(reason), ClaimStatusReports.parse(json, 0L))
        }
        // Strict but unusual forms are fine: whitespace, escapes, other numbers.
        val loose = """ { "schema" : 1 , $keys , "x" : [ true , false , null , -0.5e+3 , "\u00e9\/\n" ] } """
        assertTrue(ClaimStatusReports.parse(loose, 0L) is ClaimStatusReports.Result.Accepted)
        // `1.0` is a different schema spelling, not schema 1.
        assertEquals(
            ClaimStatusReports.Result.UnknownSchema("1.0"),
            ClaimStatusReports.parse("""{"schema":1.0,$keys}""", 0L),
        )
    }

    private fun strict(text: String) = StrictJson.parse(text, ClaimStatusReports.MAX_NESTING)

    private fun rejectsStrict(text: String) {
        try {
            strict(text)
            fail("accepted: $text")
        } catch (_: StrictJson.Failure) { }
    }

    @Test fun strictJsonDecodesStrings() {
        // A surrogate pair, escaped or raw, decodes to the one code point.
        val face = String(Character.toChars(0x1F600))
        assertEquals(StrictJson.Value.Str(face), strict(""""\ud83d\ude00""""))
        assertEquals(StrictJson.Value.Str(face), strict("\"$face\""))
        assertEquals(2, face.length)
        // Escaped backslashes and quotes, and every short escape.
        assertEquals(StrictJson.Value.Str("""a\b"c\"""), strict(""""a\\b\"c\\""""))
        assertEquals(StrictJson.Value.Str("/\b\u000C\n\r\t"), strict(""""\/\b\f\n\r\t""""))
        assertEquals(StrictJson.Value.Str("é"), strict(""""\u00E9""""))
        // A backslash before the closing quote escapes it: unterminated.
        rejectsStrict(""""abc\"""")
        rejectsStrict(""""\u12"""")
        rejectsStrict(""""\u12G4"""")
        rejectsStrict(""""\x41"""")
        rejectsStrict("\"line\nbreak\"")
    }

    @Test fun strictJsonRejectsDuplicateNamesHoweverSpelled() {
        val keys = """"checked":[],"claimed":[]"""
        listOf(
            """{"schema":1,"schema":2,$keys}""",
            """{"schema":1,"sch\u0065ma":2,$keys}""",
            """{"\u0073\u0063\u0068\u0065\u006d\u0061":2,"schema":1,$keys}""",
            """{"schema":1,$keys,"checked":["$localA"]}""",
        ).forEach { json ->
            rejectsStrict(json)
            assertEquals(
                ClaimStatusReports.Result.Rejected("report is not strict JSON"),
                ClaimStatusReports.parse(json, 0L),
            )
        }
        // An escaped name that is not a duplicate is just another name.
        assertEquals(
            StrictJson.Value.Obj(mapOf("schema" to StrictJson.Value.Num("1"))),
            strict("""{"sch\u0065ma":1}"""),
        )
    }

    @Test fun strictJsonNumberBoundaries() {
        listOf(
            "0", "-0", "1", "-1", "10", "0.5", "-0.5", "1e5", "1E5", "1e+5", "1e-5",
            "1.25e-10", "123456789012345678901234567890",
        ).forEach { number ->
            assertEquals(StrictJson.Value.Num(number), strict(number))
        }
        listOf(
            "01", "-01", "00", "1.", ".5", "-", "--1", "+1", "1e", "1e+", "1e-", "1.e5",
            "0x10", "Infinity", "-Infinity", "NaN", "1_000", "١",
        ).forEach(::rejectsStrict)
        val keys = """"checked":[],"claimed":[]"""
        // Only the number 1 written as `1` is schema 1.
        listOf("1.0", "1e0", "10", "-1", "0").forEach { schema ->
            assertEquals(
                ClaimStatusReports.Result.UnknownSchema(schema),
                ClaimStatusReports.parse("""{"schema":$schema,$keys}""", 0L),
            )
        }
        // Stored receivedAt: a whole number that fits in a Long.
        val reportFile = File(directory, "ryve_claim_status.json")
        fun stored(receivedAt: String) =
            """{"schema":1,$keys,"receivedAt":$receivedAt}"""
        reportFile.writeText(stored(Long.MAX_VALUE.toString()))
        assertEquals(Long.MAX_VALUE, store().readReport()?.receivedAt)
        reportFile.writeText(stored("0"))
        assertEquals(0L, store().readReport()?.receivedAt)
        listOf("9223372036854775808", "1.0", "1e3", "\"1\"").forEach { receivedAt ->
            reportFile.writeText(stored(receivedAt))
            assertNull(receivedAt, store().readReport())
        }
    }

    @Test fun storedFilesAreReadStrictly() {
        val store = store()
        ipc(store).reportClaimStatus(report(listOf(localA), listOf(localA)))
        assertEquals(listOf(localA), store.readReport()?.claimed)
        val reportFile = File(directory, "ryve_claim_status.json")
        val keysFile = File(directory, "hosted_station_public_keys.json")
        listOf(
            "[".repeat(5000) + "]".repeat(5000),
            """{"schema":1,"checked":['$localA'],"claimed":[],"receivedAt":1}""",
            """{"schema":1,"checked":[],"claimed":[],"receivedAt":1.5}""",
            """{"schema":1,"checked":[],"claimed":[]} // "receivedAt":1""",
        ).forEach { text ->
            reportFile.writeText(text)
            assertNull(text, store.readReport())
        }
        keysFile.writeText("""{"keys":['$hostedA']}""")
        assertEquals(emptyList<String>(), store.readHostedKeys())
        keysFile.writeText("""{"keys":["$hostedA"],"x":""" + "[".repeat(20) + "]".repeat(20) + "}")
        assertEquals(emptyList<String>(), store.readHostedKeys())
        store.writeHostedKeys(listOf(hostedA))
        assertEquals(listOf(hostedA), store.readHostedKeys())
    }

    @Test fun persistsTheLastAcceptedReport() {
        clock = 5_000L
        ipc().reportClaimStatus(report(listOf(localA, hostedA), listOf(localA)))
        clock = 6_000L
        // A malformed report later keeps the earlier one.
        ipc().reportClaimStatus(report(listOf(localA), listOf(hostedA)))
        val stored = store().readReport()
        assertEquals(ClaimStatusReport(listOf(localA, hostedA), listOf(localA), 5_000L), stored)
        assertEquals(stored, published.single())
        clock = 7_000L
        ipc().reportClaimStatus(report(listOf(localA, hostedA), emptyList()))
        assertEquals(ClaimStatusReport(listOf(localA, hostedA), emptyList(), 7_000L), store().readReport())

        File(directory, "ryve_claim_status.json").writeText("{corrupt")
        assertNull(store().readReport())
        File(directory, "hosted_station_public_keys.json").writeText("""{"keys":["bad"]}""")
        assertEquals(emptyList<String>(), store().readHostedKeys())
    }

    @Test fun keyResetLeavesTheNewLocalStationUnknown() {
        val store = store()
        store.writeHostedKeys(listOf(hostedA))
        ipc(store).reportClaimStatus(report(listOf(localA, hostedA), listOf(localA, hostedA)))
        val stored = store.readReport()!!
        assertEquals(StationClaimState.CLAIMED, stored.stateOf(localA))

        // The station key is reset: the report says nothing about the new key.
        localKey = stationPrivateKey(0x02, 0x12)
        val keys = ipc(store).stationKeys()
        assertEquals(listOf(StationKey(localB, StationKeySource.LOCAL), StationKey(hostedA, StationKeySource.HOSTED)), keys)
        assertEquals(StationClaimState.UNKNOWN, stored.stateOf(localB))
        assertEquals(StationClaimState.CLAIMED, stored.stateOf(hostedA))
        assertEquals(StationClaimState.UNKNOWN, stored.stateOf(hostedB))

        ipc(store).reportClaimStatus(report(listOf(localB, hostedA), listOf(hostedA)))
        assertEquals(StationClaimState.UNCLAIMED, store.readReport()!!.stateOf(localB))
    }
}
