// `node --import ./visual/verifier-network-guard-preload.mjs <verifier>`:
// guards every browser the process launches, even through a bare
// `chromium.launch()` (see `installChromiumLaunchGuard`). The web gate and
// the acceptance sweep start every child verifier with it.
import { installChromiumLaunchGuard } from "./verifier-network-guard.mjs";

await installChromiumLaunchGuard();
