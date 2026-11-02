const { withPodfile } = require("expo/config-plugins");

const PATCH_COMMAND = `    # Backport RevenueCat's Xcode 27 initializer fix after each pod install.
    system('node', File.join(__dir__, '../scripts/patch-revenuecat-swift.js'), installer.sandbox.root.to_s) || raise('RevenueCat Swift compatibility patch failed')
`;

/** Keep the RevenueCat Swift compiler fix reproducible across Expo native generation. */
module.exports = function withRevenueCatSwiftCompatibility(config) {
    return withPodfile(config, (config) => {
        const source = config.modResults.contents;
        if (source.includes(PATCH_COMMAND)) return config;
        const postInstall = "  post_install do |installer|\n";
        if (!source.includes(postInstall)) {
            throw new Error(
                "RevenueCat Swift compatibility plugin: Podfile post_install hook not found",
            );
        }
        config.modResults.contents = source.replace(
            postInstall,
            `${postInstall}${PATCH_COMMAND}`,
        );
        return config;
    });
};
