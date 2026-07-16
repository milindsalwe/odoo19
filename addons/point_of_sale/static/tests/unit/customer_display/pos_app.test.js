import { test, expect } from "@odoo/hoot";
import { animationFrame } from "@odoo/hoot-dom";
import { setupAndMountPosApp, getFilledOrder } from "../utils";
import { definePosModels } from "../data/generate_model_definitions";

definePosModels();

test("customer display QR is cleared when the selected order changes", async () => {
    const store = await setupAndMountPosApp();
    const orderA = store.getOrder();
    const orderB = await getFilledOrder(store);

    store.setOrder(orderA);
    await animationFrame();

    store.updateCustomerDisplayQrData("data:image/png;base64,fakeqr", {
        title: "Scan the QR for payment",
    });
    await animationFrame();
    expect(store.customerDisplayQrData?.qrCode).toBe("data:image/png;base64,fakeqr");

    // Switching to a different order must drop the previous order's QR: it must not
    // leak onto a different order's cart on the shared customer-facing display.
    store.setOrder(orderB);
    await animationFrame();

    expect(store.customerDisplayQrData).toBe(null);
});

test("customer display QR survives an unrelated re-render of the same order", async () => {
    const store = await setupAndMountPosApp();
    const order = store.getOrder();
    store.setOrder(order);
    await animationFrame();

    store.updateCustomerDisplayQrData("data:image/png;base64,fakeqr", {
        title: "Scan the QR for payment",
    });
    await animationFrame();

    // Re-assigning the same order (e.g. some unrelated reactive update triggering
    // a re-render) must not clear the QR, only an actual order change should.
    store.setOrder(order);
    await animationFrame();

    expect(store.customerDisplayQrData?.qrCode).toBe("data:image/png;base64,fakeqr");
});
