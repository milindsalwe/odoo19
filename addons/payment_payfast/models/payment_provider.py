# Part of Odoo. See LICENSE file for full copyright and licensing details.

import hashlib
from urllib.parse import quote_plus

import requests

from odoo import api, fields, models
from odoo.exceptions import ValidationError

from odoo.addons.payment.logging import get_payment_logger
from odoo.addons.payment_payfast import const

_logger = get_payment_logger(__name__)


class PaymentProvider(models.Model):
    _inherit = "payment.provider"

    code = fields.Selection(
        selection_add=[("payfast", "Payfast")], ondelete={"payfast": "set default"}
    )
    payfast_merchant_id = fields.Char(
        string="Payfast Merchant ID", required_if_provider="payfast", copy=False
    )
    payfast_merchant_key = fields.Char(
        string="Payfast Merchant Key",
        required_if_provider="payfast",
        copy=False,
        groups="base.group_system",
    )
    payfast_passphrase = fields.Char(
        string="Payfast Passphrase",
        help="Required for Recurring Billing (subscriptions/tokenization). Set under Settings ->"
        " Recurring Billing on your Payfast (Sandbox) dashboard.",
        copy=False,
        groups="base.group_system",
    )

    # === CONSTRAINT METHODS === #

    @api.constrains("available_currency_ids")
    def _check_available_currency_ids(self):
        for provider in self.filtered(lambda p: p.code == "payfast"):
            if provider.available_currency_ids and any(
                cur.name not in const.SUPPORTED_CURRENCIES
                for cur in provider.available_currency_ids
            ):
                raise ValidationError(provider.env._("Only ZAR is supported by Payfast."))

    # === CRUD METHODS === #

    def _get_default_payment_method_codes(self):
        """Override of `payment` to return the default payment method codes."""
        self.ensure_one()
        if self.code != "payfast":
            return super()._get_default_payment_method_codes()
        return const.DEFAULT_PAYMENT_METHOD_CODES

    # === BUSINESS METHODS === #

    def _payfast_get_api_url(self):
        """Return the base URL to use (live or sandbox) depending on the provider's state.

        Note: self.ensure_one()

        :return: The base Payfast URL.
        :rtype: str
        """
        self.ensure_one()
        return const.PAYFAST_URLS["live" if self.is_live else "test"]

    def _payfast_generate_signature(self, values, incoming=False):
        """Generate the MD5 signature for a given set of values.

        The parameters must be ordered as they appear on the payment/notification form, and
        the passphrase (if set) must be appended at the end before hashing.
        https://developers.payfast.co.za/docs#step_2_signature

        :param dict values: The values to sign.
        :param bool incoming: Whether the values come from an incoming ITN notification (in which
                               case all posted keys are used, in the order they were received)
                               rather than an outgoing payment request.
        :return: The MD5 signature.
        :rtype: str
        """
        self.ensure_one()
        if incoming:
            ordered_keys = [k for k in values.keys() if k != "signature"]
        else:
            ordered_keys = [k for k in const.SIGNATURE_FIELDS_ORDER if k in values]

        pairs = []
        for key in ordered_keys:
            value = values.get(key)
            if value in (None, ""):
                continue
            pairs.append(f"{key}={quote_plus(str(value).strip())}")
        param_string = "&".join(pairs)

        if self.payfast_passphrase:
            param_string += f"&passphrase={quote_plus(self.payfast_passphrase.strip())}"

        return hashlib.md5(param_string.encode()).hexdigest()  # noqa: S324

    def _payfast_validate_notification_host(self, referer_host):
        """Check that an ITN notification originates from a valid Payfast host.

        :param str referer_host: The host to validate.
        :return: Whether the host is a valid Payfast host.
        :rtype: bool
        """
        return referer_host in const.VALID_NOTIFICATION_HOSTS

    def _payfast_validate_with_server(self, param_string):
        """Confirm the ITN data by posting it back to Payfast's validation endpoint.

        https://developers.payfast.co.za/docs#step_4_confirm_payment

        :param str param_string: The url-encoded notification data (without the signature check
                                  already stripped as needed).
        :return: Whether Payfast confirmed the data as valid.
        :rtype: bool
        """
        self.ensure_one()
        url = f"{self._payfast_get_api_url()}/eng/query/validate"
        try:
            response = requests.post(
                url,
                data=param_string,
                headers={"Content-Type": "application/x-www-form-urlencoded"},
                timeout=10,
            )
            response.raise_for_status()
        except requests.exceptions.RequestException:
            _logger.exception("Unable to reach Payfast to validate the notification data.")
            return False
        return response.text.strip() == "VALID"
