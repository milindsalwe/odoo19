# Part of Odoo. See LICENSE file for full copyright and licensing details.
from odoo import _, api, fields, models
from odoo.exceptions import ValidationError


class AccountTax(models.Model):
    _inherit = 'account.tax'

    l10n_us_jurisdiction_type = fields.Selection(
        selection=[
            ('state', 'State'),
            ('county', 'County'),
            ('city', 'City'),
            ('special', 'Special'),
        ],
        string="Jurisdiction Type",
    )
    l10n_us_state_id = fields.Many2one(
        comodel_name='res.country.state',
        string="State",
        compute='_compute_l10n_us_state_id', store=True, readonly=False,
        domain="[('country_id.code', '=', 'US')]",
    )
    l10n_us_county = fields.Char(
        string="County",
        compute='_compute_l10n_us_county', store=True, readonly=False,
    )
    l10n_us_city_id = fields.Many2one(
        comodel_name='res.city',
        string="City",
        compute='_compute_l10n_us_city_id', store=True, readonly=False,
        domain="[('state_id', '=', l10n_us_state_id)]",
    )
    l10n_us_exempt_tax_ids = fields.One2many(
        comodel_name='account.tax',
        inverse_name='l10n_us_exempt_parent_tax_id',
        string="Exempt Tax",
    )
    l10n_us_nontaxable_tax_ids = fields.One2many(
        comodel_name='account.tax',
        inverse_name='l10n_us_nontaxable_parent_tax_id',
        string="Nontaxable Tax",
    )
    l10n_us_exempt_parent_tax_id = fields.Many2one(
        comodel_name='account.tax',
        string="Exempt For",
        ondelete='set null',
        index='btree_not_null',
    )
    l10n_us_nontaxable_parent_tax_id = fields.Many2one(
        comodel_name='account.tax',
        string="Nontaxable For",
        ondelete='set null',
        index='btree_not_null',
    )

    @api.depends('l10n_us_jurisdiction_type')
    def _compute_l10n_us_state_id(self):
        for tax in self:
            if not tax.l10n_us_jurisdiction_type:
                tax.l10n_us_state_id = False

    @api.depends('l10n_us_jurisdiction_type')
    def _compute_l10n_us_county(self):
        for tax in self:
            if tax.l10n_us_jurisdiction_type != 'county':
                tax.l10n_us_county = False

    @api.depends('l10n_us_jurisdiction_type', 'l10n_us_state_id')
    def _compute_l10n_us_city_id(self):
        for tax in self:
            if tax.l10n_us_jurisdiction_type != 'city' or tax.l10n_us_city_id.state_id != tax.l10n_us_state_id:
                tax.l10n_us_city_id = False

    @api.constrains(
        'l10n_us_exempt_parent_tax_id', 'l10n_us_nontaxable_parent_tax_id',
        'l10n_us_exempt_tax_ids', 'l10n_us_nontaxable_tax_ids',
    )
    def _check_l10n_us_parent_tax_id(self):
        for tax in self:
            parent = tax.l10n_us_exempt_parent_tax_id | tax.l10n_us_nontaxable_parent_tax_id
            if tax in parent:
                raise ValidationError(_("A tax cannot be its own exempt or nontaxable tax."))
            # an exempt or nontaxable tax is a leaf: it cannot hold any of its own
            if parent and (
                tax.l10n_us_exempt_tax_ids
                or tax.l10n_us_nontaxable_tax_ids
                or parent.l10n_us_exempt_parent_tax_id
                or parent.l10n_us_nontaxable_parent_tax_id
            ):
                raise ValidationError(_("An exempt or nontaxable tax cannot have exempt or nontaxable taxes of its own."))
