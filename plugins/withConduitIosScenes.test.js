const {
    patchConduitAppDelegate,
    configureConduitSceneManifest,
} = require("./withConduitIosScenes");

const expoAppDelegate = `class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?
  var reactNativeFactory: RCTReactNativeFactory?

  func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    let factory = ExpoReactNativeFactory(delegate: delegate)
    reactNativeFactory = factory
#if os(iOS) || os(tvOS)
    window = UIWindow(frame: UIScreen.main.bounds)
    factory.startReactNative(
      withModuleName: "main",
      in: window,
      launchOptions: launchOptions)
#endif
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
  // Existing Expo and React Native URL handlers must be retained.
}
`;

test("defers the generated app delegate's UI startup until a window scene connects", () => {
    const patched = patchConduitAppDelegate(expoAppDelegate);
    expect(patched).not.toContain("UIWindow(frame:");
    expect(patched).not.toContain("factory.startReactNative(");
    expect(patched).toContain("conduitLaunchOptions = launchOptions");
    expect(patched).toContain(
        "var conduitLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?",
    );
    expect(patched).toContain(
        "return super.application(application, didFinishLaunchingWithOptions: launchOptions)",
    );
    expect(patched).toContain(
        "// Existing Expo and React Native URL handlers must be retained.",
    );
    expect(patchConduitAppDelegate(patched)).toBe(patched);
});

test("fails on an unfamiliar Expo startup template rather than leaving two startup paths", () => {
    expect(() => patchConduitAppDelegate("class AppDelegate {}")).toThrow(
        "Conduit iOS scenes: unsupported AppDelegate startup template",
    );
});

test("registers one programmatic window scene while preserving unrelated plist settings", () => {
    const original = {
        CustomSetting: true,
        CFBundleURLTypes: [{ Existing: "scheme" }],
    };
    const configured = configureConduitSceneManifest(original);
    expect(configured.CustomSetting).toBe(true);
    expect(configured.CFBundleURLTypes).toEqual(original.CFBundleURLTypes);
    expect(configured.UIApplicationSceneManifest).toEqual({
        UIApplicationSupportsMultipleScenes: false,
        UISceneConfigurations: {
            UIWindowSceneSessionRoleApplication: [
                {
                    UISceneConfigurationName: "Conduit",
                    UISceneDelegateClassName:
                        "$(PRODUCT_MODULE_NAME).ConduitSceneDelegate",
                },
            ],
        },
    });
    expect(configureConduitSceneManifest(configured)).toEqual(configured);
});

test("does not silently overwrite a separately configured scene delegate", () => {
    expect(() =>
        configureConduitSceneManifest({
            UIApplicationSceneManifest: {
                UISceneConfigurations: {
                    UIWindowSceneSessionRoleApplication: [
                        { UISceneDelegateClassName: "UserSceneDelegate" },
                    ],
                },
            },
        }),
    ).toThrow(
        "Conduit iOS scenes: another application scene is already configured",
    );
});
