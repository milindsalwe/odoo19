import time
from logging import getLogger

import polib

from odoo.tests import TransactionCase
from odoo.tools.translate import get_po_paths, get_translations_for_references

_logger = getLogger(__name__)


class TestLoadManifestTranslations(TransactionCase):
    @staticmethod
    def get_translations_for_references_polib(po_path, references):
        """Extract the relevant translations from the PO file, and return them as a dictionary.

        :param str po_path: Path to the PO file.
        :param list references: List of reference strings.
        :return dict: Dictionary mapping references to a dictionary mapping msgid to msgstr.
        """
        try:
            entries = polib.pofile(po_path)
        except OSError:
            return {}

        translations = {}
        for entry in entries:
            current_references = set()
            for occurrence, _line in entry.occurrences:
                if occurrence in references:
                    current_references.add(occurrence)
                    if entry.msgstr and entry.msgid:
                        translations.setdefault(occurrence, {})[entry.msgid] = entry.msgstr

        return translations

    def test_load_all_modules_duration(self):
        """Load the manifest translations for all modules and compare timings with `polib` approach."""
        all_modules = self.env['ir.module.module'].search([])
        _logger.info("Testing loading manifest translations for %d modules", len(all_modules))
        get_po_paths_duration = 0
        get_manifest_translations_duration = 0
        get_manifest_translations_using_polib_duration = 0
        t0 = time.time()
        for module in all_modules:
            t0 = time.time()
            po_paths = get_po_paths(module.name, 'fr_FR')
            get_po_paths_duration += time.time() - t0
            for po_path in po_paths:
                references = [
                    f'model:ir.module.module,description:base.module_{module.name}',
                    f'model:ir.module.module,shortdesc:base.module_{module.name}',
                    f'model:ir.module.module,summary:base.module_{module.name}',
                ]
                t0 = time.time()
                get_translations_for_references(po_path, references)
                get_manifest_translations_duration += time.time() - t0
                t0 = time.time()
                self.get_translations_for_references_polib(po_path, references)
                get_manifest_translations_using_polib_duration += time.time() - t0

        _logger.info("get_po_paths duration: %.3f", get_po_paths_duration)
        _logger.info("get_translations_for_references duration: %.3f", get_manifest_translations_duration)
        _logger.info("get_translations_for_references_polib duration: %.3f", get_manifest_translations_using_polib_duration)
        _logger.info("total duration without polib: %.3f", get_po_paths_duration + get_manifest_translations_duration)
        _logger.info("total duration with polib: %.3f", get_po_paths_duration + get_manifest_translations_using_polib_duration)

        self.assertLess(
            get_manifest_translations_duration,
            get_manifest_translations_using_polib_duration,
            "The custom implementation should be faster than the polib approach.",
        )
