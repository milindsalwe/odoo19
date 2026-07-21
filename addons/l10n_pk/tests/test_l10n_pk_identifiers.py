# Part of Odoo. See LICENSE file for full copyright and licensing details.
from odoo.exceptions import ValidationError
from odoo.tests import TransactionCase, tagged


@tagged('post_install_l10n', 'post_install', '-at_install')
class TestL10nPkIdentifiers(TransactionCase):
    def test_l10n_pk_identifiers(self):
        """Business Identification (vat) and Consumer Identification on a PK partner."""
        partner = self.env['res.partner'].create({
            'name': 'PK Partner',
            'country_id': self.env.ref('base.pk').id,
        })

        # Business Identification: relabeled Tax ID validating the NTN/CNIC formats.
        self.assertEqual(self.env.ref('base.pk').vat_label, 'Business Identification')
        for value in ('4174942', '1234567-8', '12345-1234567-8'):
            partner.vat = value
            self.assertEqual(partner.vat, value)
        for value in ('12345', '1234abc'):
            with self.assertRaises(ValidationError):
                partner.vat = value
        # A rejection reports the accepted formats back to the user.
        with self.assertRaisesRegex(ValidationError, '12345-1234567-8'):
            partner.vat = '123'

        # Consumer Identification: offered for PK only, stored normalized.
        metadata = partner.available_additional_identifiers_metadata
        self.assertIn('PK_CN', metadata)
        self.assertFalse(metadata['PK_CN'].get('display_optional'))
        partner._set_additional_identifier('PK_CN', '4210112345678')
        self.assertEqual(partner.additional_identifiers.get('PK_CN'), '42101-1234567-8')
        for value in ('12345', '4210112345abc'):
            with self.assertRaises(ValidationError):
                partner._set_additional_identifier('PK_CN', value)

        be_partner = self.env['res.partner'].create({
            'name': 'BE Partner',
            'country_id': self.env.ref('base.be').id,
        })
        self.assertNotIn('PK_CN', be_partner.available_additional_identifiers_metadata)
