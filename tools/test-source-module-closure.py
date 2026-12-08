#!/usr/bin/env python3
"""Small archived fixtures for the parse-only release ESM closure check."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
import zipfile

SPEC = importlib.util.spec_from_file_location('source_closure', Path(__file__).with_name('verify-source-module-closure.py'))
CLOSURE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CLOSURE)


class SourceClosureTests(unittest.TestCase):
    def check_archive(self, files):
        with tempfile.TemporaryDirectory(prefix='axiom-esm-closure-') as temp:
            archive = Path(temp) / 'source.zip'
            with zipfile.ZipFile(archive, 'w') as output:
                for name, content in files.items():
                    output.writestr('AxiomaTeX-Source-fixture/' + name, content)
            return CLOSURE.verify(archive)

    def test_relative_exports_and_imports_are_checked_without_execution(self):
        result = self.check_archive({'tools/gate.mjs': "import '../app/a.mjs'; export * from '../app/b.mjs'; throw Error('must never execute');",
                                     'app/a.mjs': "import fs from 'node:fs';", 'app/b.mjs': 'export const b=1;'})
        self.assertTrue(result['ok'], result)
        self.assertEqual(result['relativeStaticImports'], 2)
        self.assertEqual(result['externalSpecifiers'], ['node:fs'])

    def test_excluded_static_helper_is_rejected(self):
        result = self.check_archive({'tools/gate.mjs': "import './diagnostic/helper.mjs';"})
        self.assertFalse(result['ok'])
        self.assertEqual(result['errors'][0]['missing'], 'tools/diagnostic/helper.mjs')

    def test_fixture_strings_and_explicit_dynamic_candidates_are_not_static_imports(self):
        result = self.check_archive({'tools/gate.mjs': '''const html="<script type=module>import './browser-fixture.mjs';</script>";
if(process.env.CANDIDATE) await import('./diagnostic/helper.mjs');'''})
        self.assertTrue(result['ok'], result)
        self.assertEqual(result['relativeStaticImports'], 0)

    def test_invalid_module_syntax_is_rejected(self):
        result = self.check_archive({'app/broken.mjs': 'export const = ;'})
        self.assertFalse(result['ok'])
        self.assertIn('SyntaxError', result['errors'][0]['error'])

    def test_percent_encoded_filename_uses_url_semantics(self):
        result = self.check_archive({'app/main.mjs': "import './space%20name.mjs?cache=1#v'; import './a%23b%3Fc.mjs';",
                                     'app/space name.mjs': '', 'app/a#b?c.mjs': ''})
        self.assertTrue(result['ok'], result)
        self.assertEqual(result['relativeStaticImports'], 2)

    def test_literal_percent_filename_cannot_substitute_for_decoded_target(self):
        result = self.check_archive({'app/main.mjs': "import './space%20name.mjs';", 'app/space%20name.mjs': ''})
        self.assertFalse(result['ok'])
        self.assertEqual(result['errors'][0]['missing'], 'app/space name.mjs')

    def test_directory_scan_reads_utf8_modules(self):
        with tempfile.TemporaryDirectory(prefix='axiom-esm-closure-dir-') as temp:
            root = Path(temp)
            (root / 'app').mkdir()
            (root / 'app' / 'a.mjs').write_text("import './b.mjs';\nexport const dash = '— · α';\n", encoding='utf-8')
            (root / 'app' / 'b.mjs').write_text("export const note = '✓ naïve résumé';\n", encoding='utf-8')
            result = CLOSURE.verify(root)
            self.assertTrue(result['ok'], result)
            self.assertEqual(result['parsedModules'], 2)
            self.assertEqual(result['relativeStaticImports'], 1)


if __name__ == '__main__':
    unittest.main(verbosity=2)
