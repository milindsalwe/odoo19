import { expect, test } from "@odoo/hoot";
import { animationFrame } from "@odoo/hoot-dom";
import { mountWithCleanup } from "@web/../tests/web_test_helpers";
import { setupPosEnv } from "@point_of_sale/../tests/unit/utils";
import { definePosModels } from "@point_of_sale/../tests/unit/data/generate_model_definitions";
import { ControlButtons } from "@point_of_sale/app/screens/product_screen/control_buttons/control_buttons";

definePosModels();

function findControlButton(label) {
    return [...document.querySelectorAll(".control-buttons button, .control-button")].find((el) =>
        el.textContent.includes(label)
    );
}

test("showAddCourse", async () => {
    const store = await setupPosEnv();
    const order = store.addNewOrder();
    const comp = await mountWithCleanup(ControlButtons, { props: {} });

    expect(comp.showAddCourse).toBe(true);

    store.config.module_pos_restaurant = false;
    expect(comp.showAddCourse).toBe(false);
    store.config.module_pos_restaurant = true;
    order.is_refund = true;
    expect(comp.showAddCourse).toBe(false);
    order.is_refund = false;

    store.config.use_course_allocation = true;
    expect(comp.showAddCourse).toBe(false);
    store.config.use_course_allocation = false;

    const compWithRemainingButtons = await mountWithCleanup(ControlButtons, {
        props: { showRemainingButtons: true },
    });
    expect(compWithRemainingButtons.showAddCourse).toBe(false);
});

test("disables Transfer/Merge and Set Order Name for self-orders", async () => {
    const store = await setupPosEnv();
    const order = store.addNewOrder();
    await mountWithCleanup(ControlButtons, { props: { showRemainingButtons: true } });

    expect(findControlButton("Transfer / Merge").disabled).toBe(false);
    expect(findControlButton("Set Order Name").disabled).toBe(false);

    order.source = "mobile";
    await animationFrame();

    expect(findControlButton("Transfer / Merge").disabled).toBe(true);
    expect(findControlButton("Set Order Name").disabled).toBe(true);
});
