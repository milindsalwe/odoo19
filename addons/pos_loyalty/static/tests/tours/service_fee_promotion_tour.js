import * as ProductScreen from "@point_of_sale/../tests/pos/tours/utils/product_screen_util";
import * as Dialog from "@point_of_sale/../tests/generic_helpers/dialog_util";
import * as Chrome from "@point_of_sale/../tests/pos/tours/utils/chrome_util";
import * as Order from "@point_of_sale/../tests/generic_helpers/order_widget_util";
import { registry } from "@web/core/registry";

registry.category("web_tour.tours").add("ServiceFeeFullDiscountTour", {
    steps: () =>
        [
            Chrome.startPoS(),
            Dialog.confirm("Open Register"),

            // A promotion covering the whole order used to take the service fee with
            // it: the fee is carved out of the order's base lines, the reward line was
            // one of them, and a fee carved out of a base of zero is no fee at all —
            // the lines were dropped, leaving the promotion alone on the order.
            ProductScreen.clickDisplayedProduct("Item"),
            Order.hasLine({ productName: "100% on your order", price: "-50.00" }),
            Order.hasServiceFee("10.00"), // The flat $10 stands: no discount applies to it.
            ProductScreen.totalAmountIs("10.00"), // 50 - 50 + 10.

            // Same for a percentage taken from the total *before* discount: the
            // discount is not part of that total. 10% of $50 = $5.00.
            ProductScreen.selectPreset("Fixed 10", "Percent 10 before discount"),
            Order.hasServiceFee("5.00"),
            ProductScreen.totalAmountIs("5.00"), // 50 - 50 + 5.

            // A percentage taken from the total *after* discount does follow it, and
            // 10% of a fully discounted order is nothing to charge.
            ProductScreen.selectPreset("Percent 10 before discount", "Percent 10 after discount"),
            Order.doesNotHaveLine({ productName: "Service Fee" }),
            ProductScreen.totalAmountIs("0.00"),
        ].flat(),
});

registry.category("web_tour.tours").add("ServiceFeePromotionUnaffectedTour", {
    steps: () =>
        [
            Chrome.startPoS(),
            Dialog.confirm("Open Register"),

            // A discount on order discounts what was ordered: the service fee is a
            // charge on the order, not part of it, so it stays out of the discount's
            // base. 10% off $50 is $5.00 whatever the fee does.
            ProductScreen.clickDisplayedProduct("Item"),
            Order.hasServiceFee("10.00"),
            Order.hasLine({ productName: "10% on your order", price: "-5.00" }),
            ProductScreen.totalAmountIs("55.00"), // 50 + 10 - 5.

            // Scaling the fee to 3 x $10 leaves the discount at $5.00.
            ProductScreen.clickLine("Service Fee", "1"),
            ProductScreen.clickNumpad("3"),
            Order.hasServiceFee("30.00"),
            Order.hasLine({ productName: "10% on your order", price: "-5.00" }),
            ProductScreen.totalAmountIs("75.00"), // 50 + 30 - 5.

            // Pricing it at $4 a unit leaves it there too (the fee line is still
            // the selected one).
            ProductScreen.clickNumpad("Price", "4"),
            Order.hasServiceFee("12.00"),
            Order.hasLine({ productName: "10% on your order", price: "-5.00" }),
            ProductScreen.totalAmountIs("57.00"), // 50 + 12 - 5.
        ].flat(),
});
