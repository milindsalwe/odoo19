# Part of Odoo. See LICENSE file for full copyright and licensing details.
import re

from odoo import models

# NTN (7 digits, or 7 + 1 check digit) or CNIC (13 digits): 1234567, 1234567-8, 12345-1234567-8.
PK_BUSINESS_ID_RE = re.compile(r'\d{7}|\d{8}|\d{13}')


class ResPartner(models.Model):
    _inherit = 'res.partner'

    def check_vat_pk(self, vat):
        return bool(PK_BUSINESS_ID_RE.fullmatch((vat or '').replace('-', '').replace(' ', '')))

    def format_vat_pk(self, vat):
        vat = (vat or '').replace('-', '').replace(' ', '')
        if len(vat) == 8:
            return f'{vat[:-1]}-{vat[-1]}'
        if len(vat) == 13:
            return f'{vat[:5]}-{vat[5:12]}-{vat[12]}'
        return vat
