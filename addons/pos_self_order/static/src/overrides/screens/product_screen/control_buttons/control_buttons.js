import { ControlButtons } from "@point_of_sale/app/screens/product_screen/control_buttons/control_buttons";
import { patch } from "@web/core/utils/patch";
import { generateQRCodeDataUrl } from "@point_of_sale/utils";
import { DynamicQrPopup } from "@pos_self_order/overrides/components/dynamic_qr_popup/dynamic_qr_popup";
import { _t } from "@web/core/l10n/translation";

patch(ControlButtons.prototype, {
    get showDynamicQr() {
        return (
            this.pos.config.module_pos_restaurant &&
            this.pos.config.self_ordering_mode === "mobile" &&
            this.pos.config.self_ordering_pay_after === "meal"
        );
    },
    async clickDynamicQr() {
        const order = this.currentOrder;
        if (typeof order.id !== "number") {
            await this.pos.syncAllOrders({ orders: [order] });
        }
        const url = await this.pos.data.call("pos.config", "get_order_self_order_url", [
            this.pos.config.id,
            order.id,
        ]);
        if (!url) {
            this.notification.add(_t("Unable to generate a QR code for this order"), {
                type: "danger",
            });
            return;
        }
        const qrCode = generateQRCodeDataUrl(url);
        this.dialog.add(
            DynamicQrPopup,
            { qrCode, url, order },
            { onClose: () => this.pos.updateCustomerDisplayQrData(null) }
        );
        this.pos.updateCustomerDisplayQrData(qrCode, {
            title: _t("Scan to order"),
            legend: url,
        });
    },
});
