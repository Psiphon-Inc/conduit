package expo.modules.psiphontunnelcore

import org.junit.Assert.*
import org.junit.Test
import org.json.JSONObject

class PairingConfigurationTest {
    @Test fun mapsBridgeIdentityToCoreConfigAndClearsInheritedIdentity() {
        val keyBytes = ByteArray(64) { idx -> if (idx < 32) 4 else 5 }
        val privateKey = java.util.Base64.getEncoder().withoutPadding().encodeToString(keyBytes)
        val localId = java.util.Base64.getEncoder().withoutPadding().encodeToString(ByteArray(32) { 6 })
        val params = InproxyParameters.fromMap(mapOf(
            "maxClients" to 2.0, "maxPersonalClients" to 1.0,
            "personalCompartmentId" to localId, "privateKey" to privateKey,
            "limitUpstreamBytesPerSecond" to 1000.0,
            "limitDownstreamBytesPerSecond" to 1000.0,
        )) ?: error("Valid bridge parameters rejected")
        val config = JSONObject().put("InproxyProxyPersonalCompartmentID", "inherited-B")
        assertEquals(localId, params.applyPersonalPairingConfig(config))
        assertEquals(localId, config.getString("InproxyProxyPersonalCompartmentID"))
        assertEquals(1, config.getInt("InproxyMaxPersonalClients"))
        assertNull(params.copy(personalCompartmentId = null, maxPersonalClients = 0).applyPersonalPairingConfig(config))
        assertFalse(config.has("InproxyProxyPersonalCompartmentID"))
    }

    @Test fun stripsLegacyKeyDerivedPersonalCompartmentIdFromCoreConfigAndReadback() {
        // Synthetic 64-byte key: bytes 0..31 = 0x01, bytes 32..63 = 0x02.
        val keyBytes = ByteArray(64) { idx -> if (idx < 32) 1 else 2 }
        val pubBytes = keyBytes.copyOfRange(32, 64)
        val privateKey = java.util.Base64.getEncoder().withoutPadding().encodeToString(keyBytes)
        val legacyCompartmentId = java.util.Base64.getEncoder().withoutPadding().encodeToString(pubBytes)
        val randomCompartmentId =
            java.util.Base64.getEncoder().withoutPadding().encodeToString(ByteArray(32) { 3 })

        val legacyParams = InproxyParameters.fromMap(mapOf(
            "maxClients" to 2.0, "maxPersonalClients" to 2.0,
            "personalCompartmentId" to legacyCompartmentId, "privateKey" to privateKey,
            "limitUpstreamBytesPerSecond" to 1000.0,
            "limitDownstreamBytesPerSecond" to 1000.0,
        )) ?: error("Valid legacy parameters rejected")
        assertNull(legacyParams.effectivePersonalCompartmentId())

        val config = JSONObject().put("InproxyProxyPersonalCompartmentID", legacyCompartmentId)
        assertNull(legacyParams.applyPersonalPairingConfig(config))
        assertFalse(config.has("InproxyProxyPersonalCompartmentID"))
        assertEquals(0, config.getInt("InproxyMaxPersonalClients"))

        val randomParams = legacyParams.copy(personalCompartmentId = randomCompartmentId)
        assertEquals(randomCompartmentId, randomParams.effectivePersonalCompartmentId())
        assertEquals(randomCompartmentId, randomParams.applyPersonalPairingConfig(config))
        assertEquals(randomCompartmentId, config.getString("InproxyProxyPersonalCompartmentID"))
        assertEquals(2, config.getInt("InproxyMaxPersonalClients"))

        // Undecodable / non-canonical keys or IDs fail closed (null + 0 personal slots).
        val invalidCases = listOf(
            legacyParams.copy(privateKey = "corrupt-key", personalCompartmentId = randomCompartmentId),
            legacyParams.copy(privateKey = "$privateKey==", personalCompartmentId = randomCompartmentId),
            legacyParams.copy(personalCompartmentId = "$randomCompartmentId="),
            legacyParams.copy(personalCompartmentId = randomCompartmentId.substring(0, 42)),
            // URL-safe base64 alphabet ('-' / '_') is rejected.
            legacyParams.copy(personalCompartmentId = "A".repeat(41) + "-A"),
            // Non-canonical trailing bits: 43rd char 'B' (index 1) has low bit set.
            legacyParams.copy(personalCompartmentId = "A".repeat(42) + "B"),
        )
        for (invalid in invalidCases) {
            assertNull(invalid.effectivePersonalCompartmentId())
            val invalidConfig = JSONObject().put("InproxyProxyPersonalCompartmentID", randomCompartmentId)
            assertNull(invalid.applyPersonalPairingConfig(invalidConfig))
            assertFalse(invalidConfig.has("InproxyProxyPersonalCompartmentID"))
            assertEquals(0, invalidConfig.getInt("InproxyMaxPersonalClients"))
        }
    }

    @Test fun acknowledgesOnlySuccessfulCoreApplication() {
        var revision = 0L
        val pairing = PairingConfiguration({ ++revision }) {}
        pairing.restorePersisted("A")
        assertEquals(mapOf("revision" to 1L, "status" to "persisted", "personalCompartmentId" to "A"), pairing.snapshot)
        pairing.applyToCore {
            assertEquals("applying", pairing.snapshot["status"])
            assertNull(pairing.snapshot["personalCompartmentId"])
            pairing.recordCoreReadback("B")
        }
        assertEquals(mapOf("revision" to 3L, "status" to "applied", "personalCompartmentId" to "B"), pairing.snapshot)
        try {
            pairing.applyToCore { throw IllegalStateException("Core rejected configuration") }
            fail("Expected core rejection")
        } catch (_: IllegalStateException) { }
        assertEquals(mapOf("revision" to 4L, "status" to "applying", "personalCompartmentId" to null), pairing.snapshot)
        // Stop completion, not the failed restart, makes persisted configuration shareable.
        pairing.restorePersisted("C")
        assertEquals(mapOf("revision" to 5L, "status" to "persisted", "personalCompartmentId" to "C"), pairing.snapshot)
    }

    @Test fun restoresAbsentIdentityAndNewServiceReadback() {
        var revision = 20L
        val pairing = PairingConfiguration({ ++revision }) {}
        pairing.restorePersisted(null)
        assertNull(pairing.snapshot["personalCompartmentId"])
        pairing.applyToCore { pairing.recordCoreReadback("A") }
        val acknowledged = pairing.snapshot
        val restartedService = PairingConfiguration({ ++revision }) {}
        restartedService.restorePersisted("B")
        assertTrue((restartedService.snapshot["revision"] as Long) > (acknowledged["revision"] as Long))
        assertEquals("persisted", restartedService.snapshot["status"])
    }

    @Test fun stopDuringApplicationCannotBeOverwrittenByLateAcknowledgement() {
        var revision = 0L
        val pairing = PairingConfiguration({ ++revision }) {}
        pairing.applyToCore {
            pairing.applying() // A stop supersedes the in-flight core application.
            pairing.recordCoreReadback("B")
        }
        assertEquals("applying", pairing.snapshot["status"])
        assertNull(pairing.snapshot["personalCompartmentId"])
    }

    @Test fun requiresFreshReadbackForEveryCoreApplicationIncludingEmptyIdentity() {
        var revision = 0L
        val pairing = PairingConfiguration({ ++revision }) {}
        pairing.applyToCore { pairing.recordCoreReadback("A") }
        assertEquals("A", pairing.snapshot["personalCompartmentId"])
        pairing.applyToCore { /* Core returned without calling getPsiphonConfig. */ }
        assertEquals("applying", pairing.snapshot["status"])
        assertNull(pairing.snapshot["personalCompartmentId"])
        pairing.applyToCore { pairing.recordCoreReadback(null) }
        assertEquals("applied", pairing.snapshot["status"])
        assertNull(pairing.snapshot["personalCompartmentId"])
    }

    @Test fun publishesApplyingBeforeCoreCallAndAppliedOnlyAfterItReturns() {
        var revision = 0L
        val events = mutableListOf<String>()
        lateinit var pairing: PairingConfiguration
        pairing = PairingConfiguration({ ++revision }) {
            events.add("published ${pairing.snapshot["status"]}")
        }
        pairing.applyToCore {
            events.add("core called")
            pairing.recordCoreReadback("A")
            events.add("core returning")
        }
        assertEquals(listOf("published applying", "core called", "core returning", "published applied"), events)
    }
}
