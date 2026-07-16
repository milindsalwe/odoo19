import { patch } from "@web/core/utils/patch";
import { PosPayment } from "@point_of_sale/app/models/pos_payment";
import { formatCurrency } from "@point_of_sale/app/models/utils/currency";

patch(PosPayment.prototype, {
    getQrPopupProps() {
        const base = super.getQrPopupProps();
        return { ...base, frameLanguage: this.getCurrentFrameLanguage() };
    },

    getCurrentFrameLanguage() {
        const lang = this.pos_order_id?.user_id?.lang?.split("_")?.[0];
        const supportedLanguages = ["fr", "nl"];
        const frameLanguage = lang && supportedLanguages.includes(lang) ? lang : "fr";

        return frameLanguage;
    },

    handlePaymentResponse(isPaymentSuccessful) {
        if (this.payment_provider !== "bancontact_pay") {
            return super.handlePaymentResponse(...arguments);
        }

        if (isPaymentSuccessful) {
            this.setPaymentStatus("waitingScan");
            if (this.payment_method_id.bancontact_usage === "display") {
                this.payment_interface.pos.updateCustomerDisplayQrData(this.qr_code, {
                    amount: formatCurrency(this.amount, this.pos_order_id.currency),
                    provider: this.payment_provider,
                    frameLanguage: this.getCurrentFrameLanguage(),
                });
            }
        } else {
            this.setPaymentStatus("retry");
        }
        // Force the payment to fail to avoid auto-validating the order.
        // The payment success/failure will be handled by the Bancontact webhook - bancontact_pay_webhook
        return false;
    },

    handlePaymentCancelResponse(isCancelSuccessful) {
        if (isCancelSuccessful) {
            this.payment_interface.pos.updateCustomerDisplayQrData(null);
        }
        return super.handlePaymentCancelResponse(...arguments);
    },

    forceDone() {
        super.forceDone(...arguments);
        if (this.payment_provider === "bancontact_pay") {
            this.qr_code = false;
            this.payment_interface.pos.updateCustomerDisplayQrData(null);
        }
    },

    forceCancel() {
        super.forceCancel(...arguments);
        if (this.payment_provider === "bancontact_pay") {
            this.bancontact_id = false;
            this.qr_code = false;
            this.payment_interface.pos.updateCustomerDisplayQrData(null);
        }
    },
});
