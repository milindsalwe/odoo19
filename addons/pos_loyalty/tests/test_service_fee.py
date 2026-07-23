# Part of Odoo. See LICENSE file for full copyright and licensing details.

from odoo import Command
from odoo.tests import tagged

from odoo.addons.point_of_sale.tests.test_frontend import TestPointOfSaleHttpCommon


@tagged("post_install", "-at_install")
class TestPosLoyaltyServiceFee(TestPointOfSaleHttpCommon):
    def test_service_fee_survives_a_full_discount(self):
        # A promotion covering the whole order used to take the service fee with it:
        # the fee is carved out of the order's base lines, the reward line was one of
        # them, and a fee carved out of a base of zero is no fee at all.
        self.env["loyalty.program"].search([]).write({"active": False})
        self.env["product.product"].create({
            "name": "Item",
            "available_in_pos": True,
            "list_price": 50.0,
            "taxes_id": [Command.clear()],
        })
        self.env["loyalty.program"].create({
            "name": "Auto 100% on order",
            "program_type": "promotion",
            "trigger": "auto",
            "rule_ids": [Command.create({})],
            "reward_ids": [Command.create({
                "reward_type": "discount",
                "discount": 100,
                "discount_mode": "percent",
                "discount_applicability": "order",
            })],
        })
        preset_fixed = self.env["pos.preset"].create({
            "name": "Fixed 10",
            "service_fee": True,
            "service_fee_type": "fixed",
            "service_fee_amount": 10,
        })
        preset_pre_discount = self.env["pos.preset"].create({
            "name": "Percent 10 before discount",
            "service_fee": True,
            "service_fee_type": "percent",
            "service_fee_amount": 0.1,
            "service_fee_based_on": "pre_discount",
        })
        preset_post_discount = self.env["pos.preset"].create({
            "name": "Percent 10 after discount",
            "service_fee": True,
            "service_fee_type": "percent",
            "service_fee_amount": 0.1,
            "service_fee_based_on": "post_discount",
        })
        self.main_pos_config.write({
            "use_presets": True,
            "default_preset_id": preset_fixed.id,
            "available_preset_ids": [Command.set([preset_pre_discount.id, preset_post_discount.id])],
        })
        self.main_pos_config.with_user(self.pos_user).open_ui()
        self.start_tour(
            "/pos/ui/%d" % self.main_pos_config.id,
            "ServiceFeeFullDiscountTour",
            login="pos_user",
        )

    def test_service_fee_does_not_move_the_promotion(self):
        # A discount on order discounts what was ordered: the service fee is a
        # charge on the order, not part of it, so it stays out of the discount's
        # base. Editing the fee used to move the discount (and the discount, in
        # turn, could no longer be reconciled with the fee the cashier had set).
        # Only a gift card / eWallet reward settles the fee, as it settles the
        # whole bill.
        self.env["loyalty.program"].search([]).write({"active": False})
        self.env["product.product"].create({
            "name": "Item",
            "available_in_pos": True,
            "list_price": 50.0,
            "taxes_id": [Command.clear()],
        })
        self.env["loyalty.program"].create({
            "name": "Auto 10% on order",
            "program_type": "promotion",
            "trigger": "auto",
            "rule_ids": [Command.create({})],
            "reward_ids": [Command.create({
                "reward_type": "discount",
                "discount": 10,
                "discount_mode": "percent",
                "discount_applicability": "order",
            })],
        })
        preset = self.env["pos.preset"].create({
            "name": "Fixed 10",
            "service_fee": True,
            "service_fee_type": "fixed",
            "service_fee_amount": 10,
        })
        self.main_pos_config.write({
            "use_presets": True,
            "default_preset_id": preset.id,
            "available_preset_ids": [Command.set([])],
        })
        self.main_pos_config.with_user(self.pos_user).open_ui()
        self.start_tour(
            "/pos/ui/%d" % self.main_pos_config.id,
            "ServiceFeePromotionUnaffectedTour",
            login="pos_user",
        )
