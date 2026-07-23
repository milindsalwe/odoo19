import { PosOrderline } from "@point_of_sale/app/models/pos_order_line";
import { formatCurrency } from "@point_of_sale/app/models/utils/currency";
import { patch } from "@web/core/utils/patch";

patch(PosOrderline, {
    extraFields: {
        ...(PosOrderline.extraFields || {}),
        _e_wallet_program_id: {
            model: "pos.order.line",
            name: "_e_wallet_program_id",
            relation: "loyalty.program",
            type: "many2one",
            local: true,
        },
        gift_code: {
            model: "pos.order.line",
            name: "gift_code",
            type: "char",
            local: true,
        },
        _gift_barcode: {
            model: "pos.order.line",
            name: "_gift_barcode",
            type: "char",
            local: true,
        },
        _gift_card_id: {
            model: "pos.order.line",
            name: "_gift_card_id",
            relation: "loyalty.card",
            type: "many2one",
            local: true,
        },
        _reward_product_id: {
            model: "pos.order.line",
            name: "_reward_product_id",
            relation: "product.product",
            type: "many2one",
            local: true,
        },
    },
});

patch(PosOrderline.prototype, {
    setOptions(options) {
        if (options.eWalletGiftCardProgram) {
            this._e_wallet_program_id = options.eWalletGiftCardProgram;
        }
        if (options.giftBarcode) {
            this._gift_barcode = options.giftBarcode;
        }
        if (options.giftCardId) {
            this._gift_card_id = options.giftCardId;
        }
        return super.setOptions(...arguments);
    },
    getEWalletGiftCardProgramType() {
        return this._e_wallet_program_id && this._e_wallet_program_id.program_type;
    },
    ignoreLoyaltyPoints({ program }) {
        return (
            (["gift_card", "ewallet"].includes(program.program_type) &&
                this._e_wallet_program_id?.id !== program.id) ||
            this.settled_invoice_id ||
            this.settled_order_id
        );
    },
    isGlobalDiscountApplicable() {
        if (this.isGiftCardOrEWalletReward()) {
            return false;
        }
        return super.isGlobalDiscountApplicable?.() ?? true;
    },
    isGiftCardOrEWalletReward() {
        const coupon = this.coupon_id;
        if (!coupon || !this.is_reward_line) {
            return false;
        }
        return ["ewallet", "gift_card"].includes(coupon.program_id?.program_type);
    },
    getGiftCardOrEWalletBalance() {
        const coupon = this.coupon_id;
        return formatCurrency(coupon?.points || 0, this.currency);
    },
    getDisplayClasses() {
        return {
            ...super.getDisplayClasses(),
            "fst-italic": this.is_reward_line,
        };
    },
    canBeMergedWith(orderline) {
        return (
            super.canBeMergedWith(...arguments) &&
            this._e_wallet_program_id === orderline._e_wallet_program_id
        );
    },
    isServiceFeeApplicable() {
        const coupon = this.coupon_id;
        if ((coupon && !this.is_reward_line) || this.isGiftCardOrEWalletReward()) {
            return false;
        }
        // A discount reward reduces the base the fee is taken from only when the
        // preset says so — the rule pos_discount applies to its own global discount
        // line. Anywhere else the reward has no business in that base: it would make
        // a fixed fee, which no discount applies to, shrink with the discount, and a
        // fee based on the total *before* discount follow the discount anyway. Worse,
        // a discount covering the whole order collapses the base to zero, and a fee
        // carved out of a zero base is no fee at all: the lines are dropped.
        if (this.is_reward_line && this.reward_id?.reward_type === "discount") {
            const preset = this.order_id?.preset_id;
            return (
                preset?.service_fee_type === "percent" &&
                preset?.service_fee_based_on === "post_discount"
            );
        }
        return super.isServiceFeeApplicable?.() ?? true;
    },
    isRefund() {
        return super.isRefund(...arguments) && !this.is_reward_line;
    },
});
