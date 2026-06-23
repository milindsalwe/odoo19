# Part of Odoo. See LICENSE file for full copyright and licensing details.

from freezegun import freeze_time

from odoo.tests import tagged

from odoo.addons.website_sale.tests.common import WebsiteSaleCommon


@tagged("post_install", "-at_install")
class TestAutoUnpublishOutOfStock(WebsiteSaleCommon):
    """Auto (un)publishing based on stock availability.

    Behaves the same whether `stock` is installed or not.
    """

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.website.unpublish_out_of_stock = True

    def test_auto_republish_when_stock_restored(self):
        """A product auto-unpublished due to OOS must republish when stock is added."""
        variant = self._create_product(
            is_storable=True,
            allow_out_of_stock_order=False,
            website_published=True,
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
                qty_available=0,
            )
            template = variant.product_tmpl_id
            self.assertFalse(template.is_published)
            self.assertTrue(template.auto_unpublished_date)
        with freeze_time("2026-01-01 11:00:00"):
            template.is_published = True
            self.assertTrue(template.is_published)
