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

import android.content.Context

/** Wires the claim status classes (`StationClaimStatus.kt`) to the app. */
object StationClaimStatusAndroid {
    private const val TAG = "StationClaimStatus"

    fun store(context: Context): ClaimStatusStore =
        ClaimStatusStore(context.applicationContext.filesDir, Utils::writeAtomicJson)

    fun ipc(context: Context, authorize: (operation: String) -> Unit): StationClaimIpc {
        val appContext = context.applicationContext
        return StationClaimIpc(
            authorize = authorize,
            localPrivateKey = { InproxyParameters.load(appContext)?.privateKey },
            store = store(appContext),
            now = System::currentTimeMillis,
            onReport = ClaimStatusEvents::publish,
            log = { message -> AppLogStore.info(appContext, TAG, message) },
        )
    }
}
