# Jura font provenance

The existing `Jura-Regular.otf` and `Jura-Bold.otf` identify the OFL Jura
project, version 5.106, in their embedded metadata (`strings`). Medium comes
from that same project and version, not a variable font or synthesized weight.

- File: `Jura-Medium.otf` (static OpenType, weight 500).
- Version: 5.106.
- Upstream revision: `f9df75d92c93324e74e5ec0df6d91c8ee4b84b5a`.
- [Source download](https://raw.githubusercontent.com/ossobuffo/jura/f9df75d92c93324e74e5ec0df6d91c8ee4b84b5a/fonts/otf/Jura-Medium.otf).
- SHA-256: `dfc2191fd9da6ea27981ca5e4ce3b31b74228824e5c131eac38eb70f50c6675f`.
- License: SIL Open Font License 1.1; upstream text in `Jura-OFL.txt`.

Both Expo loaders register this file as `JuraMedium`. Use the family directly;
do not request synthetic `fontWeight: "500"` on another Jura family.
