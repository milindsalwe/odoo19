from odoo import _, models
from odoo.exceptions import UserError

class AccountMoveSendWizard(models.TransientModel):
    _inherit = 'account.move.send.wizard'

    # -------------------------------------------------------------------------
    # DEFAULTS
    # -------------------------------------------------------------------------

    def _get_peppol_checkbox_label(self, default_label):
        self.ensure_one()
        pdp_partner = self.move_id.partner_id.commercial_partner_id.with_company(self.company_id)
        if self.company_id._get_peppol_proxy_type() != 'pdp' or pdp_partner._get_pdp_receiver_identification_info()[0] != 'pdp':
            return super()._get_peppol_checkbox_label(default_label)
        return self.env._("French E-Invoicing")

    def _get_peppol_checkbox_addendum_disable_reason(self):
        self.ensure_one()
        pdp_partner = self.move_id.partner_id.commercial_partner_id.with_company(self.company_id)
        if pdp_partner._get_pdp_receiver_identification_info()[0] != 'pdp':
            return super()._get_peppol_checkbox_addendum_disable_reason()
        partner_is_valid = pdp_partner.peppol_verification_state == 'valid'
        verification_display_state_map = dict(pdp_partner._fields['pdp_verification_display_state']._description_selection(self.env))
        reason = None
        if pdp_partner._l10n_fr_pdp_is_b2c():
            reason = self.env._("no VAT")
        if not partner_is_valid:
            reason = verification_display_state_map[pdp_partner.pdp_verification_display_state]
        if self.move_id.peppol_is_sent:
            reason = self.env._("Previously sent")
        if reason:
            return f" ({reason})"
        return ""

    def action_send_and_print(self, allow_fallback_pdf=False):
        self.ensure_one()

        if self.move_id.company_id.account_fiscal_country_id.code == 'FR':
            partner = self.move_id.partner_id.commercial_partner_id

            if partner.peppol_eas != '0225':

                id_type, id_value = partner._l10n_fr_pdp_get_base_identifier()
                siret = id_value if id_type == 'siret' else False
                siren = id_value[:9] if id_type in ('siret', 'siren') else False

                if siren:
                    # by checking the annuaire lines on IAP, If only one line containing the siren exists, set the endpoint to that identifier
                    # if more than one line exists, prompt the user to go the partner's settings and choose the correct identifier, because if
                    # other lines exist, there is no way for us to know which of them is the correct one
                    lookup_result = self.env['res.partner']._active_annuaire_registries(siren)

                    if lookup_result and lookup_result.get('in_annuaire'):
                        if lookup_result.get('count') == 1:
                            partner.write({
                                'peppol_eas': '0225',
                                'peppol_endpoint': lookup_result.get('identifiers')[0]
                            })
                        elif lookup_result.get('count') > 1:
                            raise UserError(_(
                                "Multiple active registrations were found in the French directory for %(partner)s. "
                                "Please go to the partner's configuration page and select the correct e-invoicing identifier before sending.",
                                partner.display_name
                            ))

                    else:
                        on_peppol = False
                        valid_peppol_lookups = []
                        if partner.vat:
                            valid_peppol_lookups.append(('9957', partner.vat))
                        if siret:
                            valid_peppol_lookups.append(('0009', siret))
                        if siren:
                            valid_peppol_lookups.append(('0002', siren))

                        for eas, endpoint in valid_peppol_lookups:
                            peppol_state = self.env['res.partner']._get_peppol_verification_state(
                                endpoint,
                                eas,
                                partner._get_peppol_edi_format()
                            )
                            if peppol_state == 'valid':
                                partner.write({
                                    'peppol_eas': eas,
                                    'peppol_endpoint': endpoint
                                })
                                on_peppol = True
                                break

                        if not on_peppol:
                            partner.write({
                                'peppol_eas': '0225',
                                'peppol_endpoint': siren
                            })

        return super().action_send_and_print(allow_fallback_pdf=allow_fallback_pdf)
