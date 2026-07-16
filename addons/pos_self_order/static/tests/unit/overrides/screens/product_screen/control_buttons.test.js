import { expect, describe, test } from "@odoo/hoot";
import { mountWithCleanup, onRpc, patchWithCleanup } from "@web/../tests/web_test_helpers";
import { setupPosEnv, getFilledOrder } from "@point_of_sale/../tests/unit/utils";
import { definePosModels } from "@point_of_sale/../tests/unit/data/generate_model_definitions";
import { ControlButtons } from "@point_of_sale/app/screens/product_screen/control_buttons/control_buttons";

definePosModels();

test("showDynamicQr", async () => {
    const store = await setupPosEnv();
    store.addNewOrder();
    const comp = await mountWithCleanup(ControlButtons, { props: {} });

    store.config.module_pos_restaurant = true;
    store.config.self_ordering_mode = "mobile";
    store.config.self_ordering_pay_after = "meal";
    expect(comp.showDynamicQr).toBe(true);

    store.config.self_ordering_pay_after = "each";
    expect(comp.showDynamicQr).toBe(false);

    store.config.self_ordering_pay_after = "meal";
    store.config.self_ordering_mode = "kiosk";
    expect(comp.showDynamicQr).toBe(false);

    store.config.self_ordering_mode = "mobile";
    store.config.module_pos_restaurant = false;
    expect(comp.showDynamicQr).toBe(false);
});

describe("clickDynamicQr", () => {
    test("opens no popup and warns when the server returns no url", async () => {
        const store = await setupPosEnv();
        store.addNewOrder();
        onRpc("pos.config", "get_order_self_order_url", () => false);
        const comp = await mountWithCleanup(ControlButtons, { props: {} });

        let notified = null;
        patchWithCleanup(comp.notification, {
            add(message, options) {
                notified = { message, options };
            },
        });
        let dialogOpened = false;
        patchWithCleanup(comp.dialog, {
            add() {
                dialogOpened = true;
            },
        });

        await comp.clickDynamicQr();

        expect(dialogOpened).toBe(false);

        expect(notified).toMatchObject({
            message: "Unable to generate a QR code for this order",
            options: { type: "danger" },
        });
    });

    test("syncs the order if needed, then opens the popup and updates the customer display", async () => {
        const store = await setupPosEnv();
        const order = await getFilledOrder(store);
        onRpc(
            "pos.config",
            "get_order_self_order_url",
            () => "http://example.com/pos-self/1/order/abc"
        );
        const comp = await mountWithCleanup(ControlButtons, { props: {} });

        let dialogArgs = null;
        patchWithCleanup(comp.dialog, {
            add(component, props, options) {
                dialogArgs = { component, props, options };
            },
        });
        const customerDisplayQrCalls = [];
        patchWithCleanup(store, {
            updateCustomerDisplayQrData(qrCode, extra) {
                customerDisplayQrCalls.push({ qrCode, extra });
            },
        });

        expect(order.id).toBeOfType("string");
        await comp.clickDynamicQr();

        expect(order.id).toBeOfType("number");
        expect(dialogArgs.props).toMatchObject({
            url: "http://example.com/pos-self/1/order/abc",
            order,
        });
        expect(dialogArgs.props.qrCode).toInclude("data:image");
        expect(customerDisplayQrCalls).toHaveLength(1);
        expect(customerDisplayQrCalls[0]).toEqual({
            qrCode: dialogArgs.props.qrCode,
            extra: { title: "Scan to order", legend: "http://example.com/pos-self/1/order/abc" },
        });

        dialogArgs.options.onClose();
        expect(customerDisplayQrCalls).toHaveLength(2);
        expect(customerDisplayQrCalls[1]).toEqual({ qrCode: null, extra: undefined });
    });

    test("does not re-sync an already-saved order, even with newer unsynced edits", async () => {
        const store = await setupPosEnv();
        const order = await getFilledOrder(store);
        await store.syncAllOrders({ orders: [order] });
        expect(order.id).toBeOfType("number");

        order.markDirty();
        expect(order.isDirty()).toBe(true);

        onRpc(
            "pos.config",
            "get_order_self_order_url",
            () => "http://example.com/pos-self/1/order/abc"
        );
        const comp = await mountWithCleanup(ControlButtons, { props: {} });

        let syncCalled = false;
        patchWithCleanup(store, {
            async syncAllOrders() {
                syncCalled = true;
            },
        });

        await comp.clickDynamicQr();

        expect(syncCalled).toBe(false);
    });
});
