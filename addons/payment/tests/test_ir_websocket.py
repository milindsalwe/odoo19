# Part of Odoo. See LICENSE file for full copyright and licensing details.

from unittest.mock import patch

from odoo.tests import tagged

from odoo.addons.bus.models.ir_websocket import IrWebsocket
from odoo.addons.payment.tests.common import PaymentCommon


@tagged("-at_install", "post_install")
class TestIrWebsocket(PaymentCommon):
    def setUp(self):
        super().setUp()
        self.tx = self._create_transaction("redirect")
        access_token = self._generate_test_access_token(self.tx.id)
        self.channel = f"payment_transaction_channel:{self.tx.id},{access_token}"
        self.IrWebsocket = self.env["ir.websocket"]

    def test_valid_channel_resolves_to_transaction(self):
        tx = self.IrWebsocket._get_transaction_from_channel(self.channel)
        self.assertEqual(tx, self.tx)

    def test_channel_with_invalid_token_is_rejected(self):
        channel = f"payment_transaction_channel:{self.tx.id},bad-token"
        tx = self.IrWebsocket._get_transaction_from_channel(channel)
        self.assertFalse(tx)

    def test_channel_with_unknown_transaction_is_rejected(self):
        access_token = self._generate_test_access_token(0)
        channel = f"payment_transaction_channel:0,{access_token}"
        tx = self.IrWebsocket._get_transaction_from_channel(channel)
        self.assertFalse(tx)

    def test_subscription_notifies_status_of_subscribed_transaction(self):
        PaymentTransaction = self.registry["payment.transaction"]
        self._update_transaction(self.tx, is_post_processed=True)  # Only these are re-sent
        with (
            patch.object(IrWebsocket, "_subscribe"),  # Skip the websocket-only base subscription
            patch.object(PaymentTransaction, "_notify_status", autospec=True) as notify_mock,
        ):
            self.IrWebsocket._subscribe({"channels": [self.channel]})
        self.assertEqual(notify_mock.call_args.args[0], self.tx)

    def test_subscription_skips_transaction_not_yet_post_processed(self):
        # A transaction can be in a final state but not yet post-processed, as processing and
        # post-processing commit separately. Re-sending its status would redirect the client early.
        PaymentTransaction = self.registry["payment.transaction"]
        self._update_transaction(self.tx, state="done")
        with (
            patch.object(IrWebsocket, "_subscribe"),  # Skip the websocket-only base subscription
            patch.object(PaymentTransaction, "_notify_status", autospec=True) as notify_mock,
        ):
            self.IrWebsocket._subscribe({"channels": [self.channel]})
        self.assertEqual(notify_mock.call_count, 0)

    def test_subscription_to_invalid_channel_notifies_nothing(self):
        PaymentTransaction = self.registry["payment.transaction"]
        channel = f"payment_transaction_channel:{self.tx.id},bad-token"
        with (
            patch.object(IrWebsocket, "_subscribe"),  # Skip the websocket-only base subscription
            patch.object(PaymentTransaction, "_bus_send") as bus_send_mock,
        ):
            self.IrWebsocket._subscribe({"channels": [channel]})
        self.assertEqual(bus_send_mock.call_count, 0)
