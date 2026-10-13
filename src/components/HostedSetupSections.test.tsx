import { createInstance } from "i18next";
import { I18nextProvider } from "react-i18next";
import { act, create } from "react-test-renderer";

import { PrimaryActionBlock } from "@/src/components/HostedSetupSections";
import {
    type HostedAuthReadiness,
    HostedAuthServiceError,
} from "@/src/hosted/auth/types";
import translationEN from "@/src/i18n/locales/en/translation.json";

it("keeps SDK loading/failure recoverable and enables sign-in only when ready", async () => {
    const i18n = createInstance();
    await i18n.init({
        lng: "en",
        resources: { en: { translation: translationEN } },
    });
    let retries = 0;
    const error = new HostedAuthServiceError({
        code: "unavailable",
        message: "private SDK diagnostic",
        userMessage: "Check your connection and try again.",
    });
    const render = (authReadiness: HostedAuthReadiness) => (
        <I18nextProvider i18n={i18n}>
            <PrimaryActionBlock
                onboardingAction="sign_in"
                setupReady
                authReadiness={authReadiness}
                authPhase="signed_out"
                actionPending={false}
                activatePlan={null}
                activateOfferingsLoading={false}
                activateOfferingsError={null}
                onSignInGoogle={() => {}}
                onSignInApple={() => {}}
                onSignInEmailCode={() => {}}
                onPurchase={() => {}}
                onRestorePurchases={() => {}}
                onRecoverAccess={() => {}}
                recoverActionPending={false}
                onOpenManage={() => {}}
            />
        </I18nextProvider>
    );
    let root!: ReturnType<typeof create>;
    await act(async () => {
        root = create(render({ status: "loading" }));
    });
    expect(
        root.root.findByProps({ testID: "signin-google" }).props.disabled,
    ).toBe(true);
    expect(JSON.stringify(root.toJSON())).toContain("Loading sign-in...");
    await act(async () => {
        root.update(
            render({
                status: "failed",
                error,
                retry: () => {
                    retries += 1;
                },
            }),
        );
    });
    expect(
        root.root.findByProps({ testID: "signin-google" }).props.disabled,
    ).toBe(true);
    expect(JSON.stringify(root.toJSON())).toContain(error.userMessage);
    expect(JSON.stringify(root.toJSON())).toContain("Retry sign-in");
    expect(JSON.stringify(root.toJSON())).not.toContain(error.message);
    await act(async () => {
        root.root.findByProps({ testID: "retry-signin-load" }).props.onPress();
    });
    expect(retries).toBe(1);
    await act(async () => {
        root.update(render({ status: "ready" }));
    });
    expect(
        root.root.findByProps({ testID: "signin-google" }).props.disabled,
    ).toBe(false);
    expect(
        root.root.findAllByProps({ testID: "retry-signin-load" }),
    ).toHaveLength(0);
    await act(async () => root.unmount());
});
