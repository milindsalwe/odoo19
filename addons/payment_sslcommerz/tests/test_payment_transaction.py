# Part of Odoo. See LICENSE file for full copyright and licensing details.

from odoo.tests import tagged

from odoo.addons.payment_sslcommerz import const
from odoo.addons.payment_sslcommerz.tests.common import SSLCommerzCommon


@tagged("post_install", "-at_install")
class TestPaymentTransaction(SSLCommerzCommon):
    def test_prepare_session_payload_sets_multi_card_name_for_mapped_method(self):
        payment_method = self.env.ref("payment_sslcommerz.payment_method_mobile_banking")
        tx = self._create_transaction("redirect", payment_method_id=payment_method.id)
        payload = tx._sslcommerz_prepare_session_payload()
        self.assertEqual(
            payload["multi_card_name"], const.PAYMENT_METHODS_MAPPING["mobile_banking"]
        )

    def test_prepare_session_payload_omits_multi_card_name_for_unmapped_method(self):
        payment_method = self.env.ref("payment_sslcommerz.payment_method_visa")
        tx = self._create_transaction("redirect", payment_method_id=payment_method.id)
        payload = tx._sslcommerz_prepare_session_payload()
        self.assertNotIn("multi_card_name", payload)

    def test_extract_reference_finds_reference(self):
        tx = self._create_transaction("redirect")
        reference = self.env["payment.transaction"]._extract_reference(
            "sslcommerz", self.payment_data
        )
        self.assertEqual(tx.reference, reference)

    def test_extract_amount_data_returns_amount_and_currency(self):
        tx = self._create_transaction("redirect")
        amount_data = tx._extract_amount_data(self.payment_data)
        self.assertDictEqual(
            amount_data, {"amount": tx.amount, "currency_code": tx.currency_id.name}
        )

    def test_apply_updates_confirms_transaction(self):
        tx = self._create_transaction("redirect")
        tx.with_context(payment_safe_write=True)._apply_updates(self.payment_data)
        self.assertEqual(tx.state, "done")

    def test_apply_updates_sets_payment_method(self):
        tx = self._create_transaction("redirect")
        tx.with_context(payment_safe_write=True)._apply_updates(self.payment_data)
        self.assertEqual(
            tx.payment_method_id, self.env.ref("payment_sslcommerz.payment_method_visa")
        )

    def test_apply_updates_cancels_transaction(self):
        tx = self._create_transaction("redirect")
        tx.with_context(payment_safe_write=True)._apply_updates({
            "tran_id": tx.reference,
            "status": "CANCELLED",
        })
        self.assertEqual(tx.state, "cancel")
