const fs = require("node:fs");
const path = require("node:path");
const {
    IOSConfig,
    withAppDelegate,
    withInfoPlist,
    withXcodeProject,
} = require("expo/config-plugins");

const SCENE_DELEGATE_CLASS = "$(PRODUCT_MODULE_NAME).ConduitSceneDelegate";
const LAUNCH_OPTIONS_PROPERTY =
    "  var conduitLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?\n";
const EXPO_WINDOW_STARTUP = `#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif`;

/** Defer window startup to the scene while retaining Expo's process and URL handlers. */
function patchConduitAppDelegate(source) {
    if (
        source.includes(LAUNCH_OPTIONS_PROPERTY) &&
        source.includes("    conduitLaunchOptions = launchOptions") &&
        !source.includes(EXPO_WINDOW_STARTUP)
    ) {
        return source;
    }
    const windowProperty = "  var window: UIWindow?\n";
    if (
        !source.includes(windowProperty) ||
        !source.includes(EXPO_WINDOW_STARTUP) ||
        source.includes(LAUNCH_OPTIONS_PROPERTY)
    ) {
        throw new Error(
            "Conduit iOS scenes: unsupported AppDelegate startup template",
        );
    }
    return source
        .replace(windowProperty, `${windowProperty}${LAUNCH_OPTIONS_PROPERTY}`)
        .replace(
            EXPO_WINDOW_STARTUP,
            "    conduitLaunchOptions = launchOptions",
        );
}

/** Configure a single scene without overwriting unrelated plist keys or another delegate. */
function configureConduitSceneManifest(infoPlist) {
    const manifest = infoPlist.UIApplicationSceneManifest || {};
    const configurations = manifest.UISceneConfigurations || {};
    const existing = configurations.UIWindowSceneSessionRoleApplication || [];
    if (
        existing.some(
            (scene) => scene.UISceneDelegateClassName !== SCENE_DELEGATE_CLASS,
        )
    ) {
        throw new Error(
            "Conduit iOS scenes: another application scene is already configured",
        );
    }
    return {
        ...infoPlist,
        UIApplicationSceneManifest: {
            ...manifest,
            UIApplicationSupportsMultipleScenes: false,
            UISceneConfigurations: {
                ...configurations,
                UIWindowSceneSessionRoleApplication: [
                    {
                        UISceneConfigurationName: "Conduit",
                        UISceneDelegateClassName: SCENE_DELEGATE_CLASS,
                    },
                ],
            },
        },
    };
}

/** Copy the scene delegate and register it in the existing application's sources phase. */
function installConduitSceneDelegate(
    project,
    platformProjectRoot,
    projectName,
) {
    const relativePath = path.join(projectName, "ConduitSceneDelegate.swift");
    const source = fs.readFileSync(
        path.join(__dirname, "ios/ConduitSceneDelegate.swift"),
        "utf8",
    );
    const destination = path.join(platformProjectRoot, relativePath);
    if (
        fs.existsSync(destination) &&
        !fs
            .readFileSync(destination, "utf8")
            .startsWith(
                "// @generated from plugins/ios/ConduitSceneDelegate.swift",
            )
    ) {
        throw new Error(
            "Conduit iOS scenes: refusing to overwrite an unrecognized scene delegate",
        );
    }
    fs.writeFileSync(destination, source);
    IOSConfig.XcodeUtils.addBuildSourceFileToGroup({
        filepath: relativePath,
        groupName: projectName,
        project,
    });
}

/** Reapply the UIKit scene lifecycle whenever Expo regenerates the iOS project. */
module.exports = function withConduitIosScenes(config) {
    config = withInfoPlist(config, (config) => {
        config.modResults = configureConduitSceneManifest(config.modResults);
        return config;
    });
    config = withAppDelegate(config, (config) => {
        if (config.modResults.language !== "swift") {
            throw new Error(
                "Conduit iOS scenes: a Swift AppDelegate is required",
            );
        }
        config.modResults.contents = patchConduitAppDelegate(
            config.modResults.contents,
        );
        return config;
    });
    return withXcodeProject(config, (config) => {
        installConduitSceneDelegate(
            config.modResults,
            config.modRequest.platformProjectRoot,
            config.modRequest.projectName,
        );
        return config;
    });
};

module.exports.patchConduitAppDelegate = patchConduitAppDelegate;
module.exports.configureConduitSceneManifest = configureConduitSceneManifest;
module.exports.installConduitSceneDelegate = installConduitSceneDelegate;
