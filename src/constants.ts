/*
 * Copyright (c) 2024, Psiphon Inc.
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
 *
 */

export const DEFAULT_INPROXY_MAX_CLIENTS = 2;
export const DEFAULT_INPROXY_MAX_PERSONAL_CLIENTS = 5;
export const DEFAULT_INPROXY_LIMIT_BYTES_PER_SECOND = 2 * 1000 * 1000; // 2 MB

// tunnel-core rejects zero personal peers when a personal pairing ID is set
export const INPROXY_MIN_PERSONAL_CLIENTS = 1;
// if these are maxed out, it means a potential of 8Gbps at full capacity
export const INPROXY_MAX_CLIENTS_MAX = 25;
export const INPROXY_MAX_CLIENTS_TOTAL_MAX = 30;
export const INPROXY_MAX_MBPS_PER_PEER_MAX = 40;

export const LEARN_MORE_URL = "https://conduit.psiphon.ca/en";
export const RYVE_LEARN_MORE_URL = "https://ryve.app";
export const PRIVACY_POLICY_URL =
    "https://conduit.psiphon.ca/en/conduit-privacy-policy";
export const TERMS_OF_USE_URL =
    "https://conduit.psiphon.ca/en/hosted-conduit-eula";
export const APPLE_STANDARD_EULA_URL =
    "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/";
export const RYVE_APP_LISTING_GOOGLE =
    "https://play.google.com/store/apps/details?id=network.ryve.app&referrer=utm_source%3Dconduit_app%26utm_campaign%3Dconduit_modal";

/** Ryve's Conduits screen, opened without a claim (Open Ryve on a phone browser). */
export const RYVE_CONDUITS_DEEP_LINK = "network.ryve.app://(app)/conduits";
export const RYVE_CLAIM_DEEP_LINK = `${RYVE_CONDUITS_DEEP_LINK}?claim=`;

export const APP_MAX_CONTENT_WIDTH = 600;

// Used to track storage migration success
export const CURRENT_STORAGE_VERSION = 4;

// AsyncStorage keys, centralized to prevent accidental collision
export const ASYNCSTORAGE_STORAGE_VERSION_KEY = "storageVersion";
export const ASYNCSTORAGE_HAS_ONBOARDED_KEY = "hasOnboarded";
export const ASYNCSTORAGE_WEB_ADD_TO_HOME_SCREEN_PROMPT_SEEN_KEY =
    "webAddToHomeScreenPromptSeen";
export const ASYNCSTORAGE_MOCK_INPROXY_RUNNING_KEY = "MockInproxyRunning";
export const ASYNCSTORAGE_INPROXY_MAX_CLIENTS_KEY = "InproxyMaxClients";
export const ASYNCSTORAGE_INPROXY_MAX_PERSONAL_CLIENTS_KEY =
    "InproxyMaxPersonalClients";
export const ASYNCSTORAGE_INPROXY_LIMIT_BYTES_PER_SECOND_KEY =
    "InproxyLimitBytesPerSecond";
export const ASYNCSTORAGE_INPROXY_REDUCED_START_TIME_KEY =
    "InproxyReducedStartTime";
export const ASYNCSTORAGE_INPROXY_REDUCED_END_TIME_KEY =
    "InproxyReducedEndTime";
export const ASYNCSTORAGE_INPROXY_REDUCED_MAX_CLIENTS_KEY =
    "InproxyReducedMaxClients";
export const ASYNCSTORAGE_INPROXY_REDUCED_LIMIT_BYTES_PER_SECOND_KEY =
    "InproxyReducedLimitBytesPerSecond";
export const ASYNCSTORAGE_SOUND_ENABLED_KEY = "SoundEffectsEnabled";
/** Non-secret skin preference, shared by native AsyncStorage and web localStorage. */
export const ASYNCSTORAGE_APP_SKIN_KEY = "appSkin";
/** Device-wide cooldown shared by optional hosted promotions. */
export const ASYNCSTORAGE_HOSTED_PROMOTION_DISMISSED_AT_KEY =
    "hostedPromotionDismissedAt";
/** Hosted account ID whose personal pairing link was reset and not yet re-shared (iOS/web). */
export const ASYNCSTORAGE_HOSTED_PERSONAL_PAIRING_RESHARE_ACCOUNT_KEY =
    "hostedPersonalPairingReshareAccountId";

// SecureStore keys, centralized to prevent accidental collision
export const SECURESTORE_MNEMONIC_KEY = "mnemonic";
export const SECURESTORE_ACCOUNT_KEYPAIR_BASE64_KEY =
    "accountKeyPairBase64nopad";
export const SECURESTORE_DEVICE_NONCE_KEY = "deviceNonce";
export const SECURESTORE_INPROXY_KEYPAIR_BASE64_KEY =
    "inproxyKeyPairBase64nopad";
export const SECURESTORE_ANDROID_PERSONAL_COMPARTMENT_ID_KEY =
    "androidPersonalCompartmentId";
export const SECURESTORE_CONDUIT_NAME_KEY = "conduitName";
export const SECURESTORE_HOSTED_SESSION_KEY = "hostedSession";
export const SECURESTORE_HOSTED_LAST_AUTH_PROVIDER_KEY =
    "hostedLastAuthProvider";

// useQuery query keys, centralized to prevent accidental collision
/** Cache for the decoded app skin preference. */
export const QUERYKEY_APP_SKIN = "appSkin";
/** Decoded optional hosted-promotion dismissal preference. */
export const QUERYKEY_HOSTED_PROMOTION = "hostedPromotion";
// auth
export const QUERYKEY_ACCOUNT_KEYPAIR = "accountKeyPair";
export const QUERYKEY_INPROXY_KEYPAIR = "conduitKeyPair";
// inproxy
export const QUERYKEY_INPROXY_STATUS = "inproxyStatus";
export const QUERYKEY_INPROXY_ACTIVITY_STATS_READY =
    "inproxyActivityStatsReady";
export const QUERYKEY_INPROXY_ACTIVITY_SEGMENTS = "inproxyActivitySegments";
export const QUERYKEY_INPROXY_REGIONAL_BREAKDOWN_BY_WINDOW =
    "inproxyRegionalBreakdownByWindow";
export const QUERYKEY_INPROXY_CURRENT_CONNECTED_CLIENTS =
    "inproxyCurrentConnectedClients";
export const QUERYKEY_INPROXY_CURRENT_PERSONAL_CONNECTED_CLIENTS =
    "inproxyCurrentPersonalConnectedClients";
export const QUERYKEY_INPROXY_CURRENT_COMMON_CONNECTED_CLIENTS =
    "inproxyCurrentCommonConnectedClients";
export const QUERYKEY_INPROXY_CURRENT_CONNECTING_CLIENTS =
    "inproxyCurrentConnectingClients";
export const QUERYKEY_INPROXY_CURRENT_ANNOUNCING_WORKERS =
    "inproxyCurrentAnnouncingWorkers";
export const QUERYKEY_INPROXY_TOTAL_BYTES_TRANSFERRED =
    "inproxyTotalBytesTransferred";
export const QUERYKEY_INPROXY_MUST_UPGRADE = "inproxyMustUpgrade";
export const QUERYKEY_INPROXY_IPC_EVENTS = "inproxyIpcEvents";
export const QUERYKEY_CONDUIT_NAME = "conduitName";
export const QUERYKEY_ANDROID_PERSONAL_COMPARTMENT_ID =
    "androidPersonalCompartmentId";
export const QUERYKEY_PERSONAL_PAIRING_RESHARE_NOTICE =
    "personalPairingReshareNotice";
export const QUERYKEY_NOTIFICATIONS_PERMISSIONS =
    "sync-notifications-permissions";
export const QUERYKEY_HOSTED_STATION = "hostedStation";
export const QUERYKEY_HOSTED_STATS_SUMMARY = "hostedStatsSummary";
export const QUERYKEY_HOSTED_STATS_RECENT = "hostedStatsRecent";
export const QUERYKEY_HOSTED_STATS_LIVE = "hostedStatsLive";
export const QUERYKEY_SOUND_ENABLED = "soundEffectsEnabled";

export const ASYNCSTORAGE_DASHBOARD_RECENT_WINDOW_KEY = "DashboardRecentWindow";
export const ASYNCSTORAGE_DASHBOARD_STATUS_MODE_KEY = "DashboardStatusMode";
export const ASYNCSTORAGE_DASHBOARD_STATION_MODE_KEY = "DashboardStationMode";
export const ASYNCSTORAGE_PAIRING_LANGUAGE_KEY = "PairingLanguage";

// Historical constants, used in migrations
export const V1_DEFAULT_INPROXY_MAX_CLIENTS = 2;
