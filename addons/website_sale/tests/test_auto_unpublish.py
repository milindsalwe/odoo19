# Part of Odoo. See LICENSE file for full copyright and licensing details.

from freezegun import freeze_time

from odoo.tests import tagged

from odoo.addons.website_sale.tests.common import WebsiteSaleCommon


@tagged("post_install", "-at_install")
class TestAutoUnpublishOutOfStock(WebsiteSaleCommon):
    """Auto (un)publishing based on stock availability."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.env.company.unpublish_out_of_stock = True

    def test_auto_republish_when_stock_restored(self):
        """A product auto-unpublished due to OOS must republish when stock is added."""
        variant = self._create_product(
            is_storable=True,
            allow_out_of_stock_order=False,
            website_published=True,
            website_id=self.website.id,
            qty_available=0,
        )
        template = variant.product_tmpl_id
        self.assertFalse(template.is_published)

        variant.qty_available = 5
        self.env.invalidate_all()
        self.env.add_to_compute(template._fields["is_published"], template)
        self.assertTrue(template.is_published)
        self.assertFalse(template.auto_unpublished_date)

    def test_no_re_unpublish_when_merchant_manually_republished(self):
        """A merchant republishing while OOS must prevent the system unpublishing it again."""
        with freeze_time("2026-01-01 10:00:00"):
            variant = self._create_product(
                is_storable=True,
                allow_out_of_stock_order=False,
                website_published=True,
                website_id=self.website.id,
                qty_available=0,
            )
            template = variant.product_tmpl_id
            self.assertFalse(template.is_published)
            self.assertTrue(template.auto_unpublished_date)
        with freeze_time("2026-01-01 11:00:00"):
            template.is_published = True
            self.assertTrue(template.is_published)

    def test_continue_selling_prevents_unpublish(self):
        """A product with Continue Selling on must never be auto-unpublished, even out of stock."""
        variant = self._create_product(
            is_storable=True,
            allow_out_of_stock_order=True,
            website_published=True,
            website_id=self.website.id,
            qty_available=0,
        )
        template = variant.product_tmpl_id
        self.assertTrue(template.is_published)
        self.assertFalse(template.auto_unpublished_date)

    def test_shared_product_auto_unpublished(self):
        """A product with no specific website or company (falls back to the current company)
        must still auto-unpublish."""
        variant = self._create_product(
            is_storable=True,
            allow_out_of_stock_order=False,
            website_published=True,
            website_id=False,
            qty_available=0,
        )
        template = variant.product_tmpl_id
        template.company_id = False
        self.assertFalse(template.is_published)
        self.assertTrue(template.auto_unpublished_date)

    def test_other_company_setting_is_not_affected(self):
        """Enabling the setting for one company must never auto-unpublish another company's
        product, even if they share the same website."""
        other_company = self.env["res.company"].sudo().create({"name": "Other Company"})
        self.assertFalse(other_company.unpublish_out_of_stock)

        variant = self._create_product(
            is_storable=True,
            allow_out_of_stock_order=False,
            website_published=True,
            website_id=False,
            company_id=other_company.id,
            qty_available=0,
        )
        template = variant.product_tmpl_id
        self.assertTrue(template.is_published)
        self.assertFalse(template.auto_unpublished_date)
