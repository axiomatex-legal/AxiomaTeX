#!/usr/bin/env python3
"""Focused checks for isolated-build input freezing; no build tools are executed."""
import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

SPEC = importlib.util.spec_from_file_location('axiom_isolated_build', Path(__file__).with_name('build-windows-isolated.py'))
BUILD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(BUILD)


class BuildInputFreezeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='axiom-build-input-test-')
        self.addCleanup(self.temp.cleanup)
        self.original = Path(self.temp.name) / 'original'
        self.original.mkdir()
        metadata = {'name': 'fixture', 'version': '1.0.0', 'build': {
            'directories': {'buildResources': 'desktop'},
            'files': ['desktop/main.cjs', 'app/src/main/assets/**/*', 'LICENSE', 'TRADEMARKS.md', 'BRANDING-LICENSE.txt', 'package.json']}}
        files = {'package.json': json.dumps(metadata), 'package-lock.json': '{"lockfileVersion":3}',
                 'LICENSE': 'Fixture license', 'TRADEMARKS.md': 'Fixture trademarks', 'BRANDING-LICENSE.txt': 'Fixture branding', 'desktop/main.cjs': 'module.exports = {};',
                 'desktop/icon.ico': 'original icon', 'desktop/installer/header.bmp': 'header',
                 'app/src/main/assets/index.html': '<!doctype html><title>Fixture</title>'}
        files.update({name: 'original tool input ' + name for name in BUILD.BUILD_TOOL_INPUTS})
        for name, content in files.items():
            file = self.original / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text(content, encoding='utf-8')
        self.production = BUILD.production_manifest(self.original)
        self.inputs = BUILD.build_input_manifest(self.original)
        self.snapshot = Path(self.temp.name) / 'snapshot'
        shutil.copytree(self.original, self.snapshot)

    def verify(self):
        BUILD.verify_frozen_inputs(self.original, self.snapshot, self.production, self.inputs, 'during test')

    def test_identical_original_and_snapshot_pass(self):
        self.verify()
        self.assertIn('desktop/icon.ico', self.inputs)
        self.assertIn('desktop/installer/header.bmp', self.inputs)
        self.assertIn('package-lock.json', self.inputs)
        self.assertIn('tools/build-windows-isolated.py', self.inputs)
        self.assertNotIn('desktop/icon.ico', self.production)

    def test_changed_original_icon_is_rejected_even_when_production_is_unchanged(self):
        (self.original / 'desktop/icon.ico').write_text('changed icon', encoding='utf-8')
        self.assertEqual(BUILD.production_manifest(self.original), self.production)
        with self.assertRaisesRegex(RuntimeError, 'Build inputs changed in original source.*desktop/icon.ico'):
            self.verify()

    def test_changed_snapshot_lock_is_rejected(self):
        (self.snapshot / 'package-lock.json').write_text('{"different":true}', encoding='utf-8')
        with self.assertRaisesRegex(RuntimeError, 'Build inputs changed in isolated snapshot.*package-lock.json'):
            self.verify()

    def test_changed_build_or_verification_script_is_rejected(self):
        for name in ('tools/build-windows.cjs', 'tools/verify-windows-package.cjs', 'tools/prepare-official-build.py'):
            with self.subTest(name=name):
                file = self.snapshot / name
                previous = file.read_text(encoding='utf-8')
                file.write_text('changed recipe', encoding='utf-8')
                with self.assertRaisesRegex(RuntimeError, 'Build inputs changed in isolated snapshot'):
                    self.verify()
                file.write_text(previous, encoding='utf-8')

    def test_new_build_resource_is_rejected(self):
        (self.snapshot / 'desktop/installer/added.bmp').write_text('new resource', encoding='utf-8')
        with self.assertRaisesRegex(RuntimeError, 'Build inputs changed in isolated snapshot.*added.bmp'):
            self.verify()

    def test_generated_evidence_and_build_outputs_are_excluded(self):
        for directory in (self.original, self.snapshot):
            for name in ('tests/frozen-build-inputs.json', 'tests/frozen-production-source.json',
                         'tests/build-toolchain-integrity.json', 'tests/windows-package-verification.json',
                         'dist/AxiomaTeX-Setup-1.0.0-x64.exe', 'tools/__pycache__/prepare.pyc'):
                file = directory / name
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text('generated output', encoding='utf-8')
        self.verify()

    def test_production_changes_still_use_the_original_strict_manifest(self):
        (self.snapshot / 'app/src/main/assets/index.html').write_text('changed application', encoding='utf-8')
        with self.assertRaisesRegex(RuntimeError, 'Production source changed in isolated snapshot'):
            self.verify()

    def test_source_packaging_checks_the_additional_build_input_manifest(self):
        for name in ('CONTRIBUTING.md', '.gitignore', '.gitattributes', 'EULA.md', 'PRIVACY-POLICY.md', 'SUPPORT.md', 'README.md', 'VALIDATION.md', 'READING-PRESETS.md', 'WINDOWS-BUILD.md', 'INSTALLER-SHA256.txt'):
            (self.original / name).write_text('Fixture documentation', encoding='utf-8')
        for name in ('tests', 'third-party', 'docs'):
            (self.original / name).mkdir(exist_ok=True)
        (self.original / 'docs/RELEASE-1.18.md').write_text('Fixture release guide\n', encoding='utf-8')
        (self.original / 'docs/imports').mkdir()
        (self.original / 'docs/imports/compatibility.md').write_text('Fixture import guide\n', encoding='utf-8')
        excluded = ('tests/v31-packages/real-network/cache/installed/sample/sample.sty',
                    'tests/v31-packages/real-network/resources.json',
                    'tests/v31-packages/app/native-fixture/profile/vault.json',
                    'tests/v31-packages/app/native-fixture-copy/packages/sample.sty',
                    'tests/v31-packages/app/failure-detail.json')
        retained = ('tests/v31-packages/real-network/report.json',
                    'tests/v31-packages/real-network/provenance.json',
                    'tests/v31-packages/app/report.json',
                    'tests/v31-packages/app/verified.pdf',
                    'tests/v31-packages/app/page.png',
                    'tests/v31-packages/app-1.19/report.json',
                    'docs/imports/resources.json')
        for name in (*excluded, *retained):
            file = self.original / name
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_text('Fixture probe data: ' + name, encoding='utf-8')
        shutil.copyfile(Path(__file__).with_name('package-source.py'), self.original / 'tools/package-source.py')
        (self.original / 'tests/frozen-production-source.json').write_text(json.dumps(self.production), encoding='utf-8')
        (self.original / 'tests/frozen-build-inputs.json').write_text(json.dumps(self.inputs), encoding='utf-8')
        command = [sys.executable, str(self.original / 'tools/package-source.py'),
                   '--output', str(Path(self.temp.name) / 'fixture-source.zip')]
        valid = subprocess.run(command, capture_output=True, text=True, encoding='utf-8')
        self.assertEqual(valid.returncode, 0, valid.stderr)
        self.assertEqual(json.loads(valid.stdout)['matchedBuildInputs'], len(self.inputs))
        with zipfile.ZipFile(Path(self.temp.name) / 'fixture-source.zip') as archive:
            self.assertIn('AxiomaTeX-Source-1.0.0/.gitattributes', archive.namelist())
            self.assertEqual(archive.read('AxiomaTeX-Source-1.0.0/docs/RELEASE-1.18.md'), b'Fixture release guide\n')
            self.assertEqual(archive.read('AxiomaTeX-Source-1.0.0/docs/imports/compatibility.md'), b'Fixture import guide\n')
            for name in excluded:
                self.assertNotIn('AxiomaTeX-Source-1.0.0/' + name, archive.namelist())
            for name in retained:
                self.assertEqual(archive.read('AxiomaTeX-Source-1.0.0/' + name), ('Fixture probe data: ' + name).encode())
        (self.original / 'desktop/icon.ico').write_text('unbuilt icon change', encoding='utf-8')
        changed = subprocess.run(command, capture_output=True, text=True, encoding='utf-8')
        self.assertNotEqual(changed.returncode, 0)
        self.assertIn('Source archive differs from the frozen build inputs: desktop/icon.ico', changed.stderr)


if __name__ == '__main__':
    unittest.main(verbosity=2)
