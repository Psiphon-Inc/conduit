// @generated from plugins/ios/ConduitSceneDelegate.swift; edit the template, not ios/.
internal import Expo
import React
import UIKit
import UserNotifications

/// Owns Conduit's single window while keeping Expo's app delegate integrations active.
final class ConduitSceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  private var appDelegate: AppDelegate {
    guard let delegate = UIApplication.shared.delegate as? AppDelegate else {
      preconditionFailure("Conduit scene lifecycle: AppDelegate is unavailable")
    }
    return delegate
  }

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene else { return }
    let delegate = appDelegate

    // A disconnected scene may reconnect without a new process or React runtime.
    if let existingWindow = delegate.window {
      window = existingWindow
      existingWindow.windowScene = windowScene
      existingWindow.makeKeyAndVisible()
      forwardConnectionOptions(connectionOptions)
      return
    }

    guard let factory = delegate.reactNativeFactory else {
      preconditionFailure("Conduit scene lifecycle: React Native factory is unavailable")
    }

    let launchOptions = sceneLaunchOptions(connectionOptions, processOptions: delegate.conduitLaunchOptions)

    // Seed Expo Linking's initial URL before JS starts; RN also receives launchOptions.
    forwardConnectionOptions(connectionOptions)

    let sceneWindow = UIWindow(windowScene: windowScene)
    window = sceneWindow
    // Expo integrations still inspect UIApplication.delegate.window.
    delegate.window = sceneWindow
    factory.startReactNative(withModuleName: "main", in: sceneWindow, launchOptions: launchOptions)
    delegate.conduitLaunchOptions = nil
  }

  // UIKit continues posting UIApplication notifications for RN AppState. Forward
  // callbacks only to Expo subscribers; do not post duplicate notifications.
  func sceneDidBecomeActive(_ scene: UIScene) {
    appDelegate.applicationDidBecomeActive(UIApplication.shared)
  }

  func sceneWillResignActive(_ scene: UIScene) {
    appDelegate.applicationWillResignActive(UIApplication.shared)
  }

  func sceneWillEnterForeground(_ scene: UIScene) {
    appDelegate.applicationWillEnterForeground(UIApplication.shared)
  }

  func sceneDidEnterBackground(_ scene: UIScene) {
    appDelegate.applicationDidEnterBackground(UIApplication.shared)
  }

  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    for context in URLContexts {
      _ = appDelegate.application(UIApplication.shared, open: context.url, options: openOptions(context))
    }
  }

  func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
    _ = appDelegate.application(UIApplication.shared, continue: userActivity, restorationHandler: { _ in })
  }

  private func forwardConnectionOptions(_ options: UIScene.ConnectionOptions) {
    for context in options.urlContexts {
      _ = appDelegate.application(UIApplication.shared, open: context.url, options: openOptions(context))
    }
    for activity in options.userActivities {
      _ = appDelegate.application(UIApplication.shared, continue: activity, restorationHandler: { _ in })
    }
  }

  private func openOptions(_ context: UIOpenURLContext) -> [UIApplication.OpenURLOptionsKey: Any] {
    var options: [UIApplication.OpenURLOptionsKey: Any] = [.openInPlace: context.options.openInPlace]
    if let source = context.options.sourceApplication { options[.sourceApplication] = source }
    if let annotation = context.options.annotation { options[.annotation] = annotation }
    return options
  }

  private func sceneLaunchOptions(
    _ options: UIScene.ConnectionOptions,
    processOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> [UIApplication.LaunchOptionsKey: Any] {
    var launchOptions = processOptions ?? [:]
    if let context = options.urlContexts.first {
      launchOptions[.url] = context.url
      if let source = context.options.sourceApplication { launchOptions[.sourceApplication] = source }
      if let annotation = context.options.annotation { launchOptions[.annotation] = annotation }
    }
    if let activity = options.userActivities.first(where: { $0.activityType == NSUserActivityTypeBrowsingWeb }) {
      launchOptions[.userActivityDictionary] = [
        "UIApplicationLaunchOptionsUserActivityTypeKey": activity.activityType,
        "UIApplicationLaunchOptionsUserActivityKey": activity,
      ]
    }
    if let response = options.notificationResponse {
      launchOptions[.remoteNotification] = response.notification.request.content.userInfo
    }
    return launchOptions
  }
}
