"""Asset-free package security and corresponding-source regressions."""
import json
import posixpath
import re
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from tools.package_release import SHADERS, css_banner, digest, package


class ReleasePackageTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='mascot-package-test-')
        self.repo=Path(self.temp.name)/'repo'
        self.repo.mkdir()
        self.out=Path(self.temp.name)/'package'
        names=['build.py','package.json','package-lock.json','LICENSE','COPYING','README.md','docs/DISTRIBUTION.md','docs/INTERACTIONS.md','docs/index.md','docs/INSTALL.md','docs/TROUBLESHOOTING.md','docs/DEVELOPMENT.md','docs/assets/hero.svg','docs/assets/reading-flow.svg','docs/assets/hero-small.svg','docs/assets/reading-flow-small.svg',
               'tools/package_release.py','tests/test_release_package.py','tests/test_importer.py','tests/wordpress-fixture.php','tools/wordpress-integration.py','tests/release-smoke.cjs','tests/test_release_pipeline.py',
               'tools/ci.py','tools/ci_browser_sources.py','tests/test_ci_browser.py','tests/test_admin_interactions.py','tests/admin-preview-browser.cjs','tests/admin-recovery-browser.cjs','tests/resource-timing.cjs','tools/verify_release.py','tools/diagnostic_samples.py','tests/test_diagnostic_samples.py','docs/DEVICE_SAMPLING.md','tools/translations.py','tests/test_admin_inventory.py','tests/test_admin_recovery.py','tests/test_admin_task.py','tests/admin-ui.cjs','tests/frontend-browser.cjs','tests/dialogue-browser.cjs','tests/movement-browser.cjs','tests/account-browser.cjs','tests/selection-browser.cjs','tests/capture-browser.cjs','tests/test_interaction_settings.py','tests/browser/fixture.cjs','tests/browser/synthetic-engine.js',
               'src/loader.js','src/style.css','src/engine.ts','src/resources.ts','src/framework/live2dcubismframework.ts',
               'plugin/live2d-show.php','plugin/includes/admin-import.php','plugin/includes/admin-task.php','plugin/includes/admin-settings.php','plugin/includes/admin-lifecycle.php','plugin/includes/admin-diagnostics.php','plugin/includes/admin-thumbnail.php','plugin/includes/admin-mobile.php','plugin/includes/admin-inventory.php','plugin/includes/admin-recovery.php','plugin/includes/admin-listing.php','plugin/includes/admin-readiness.php','plugin/includes/interaction-settings.php','plugin/includes/interaction-transfer.php','plugin/includes/hit-settings.php','plugin/includes/account-preferences.php','plugin/includes/capture-settings.php','plugin/includes/i18n.php','plugin/admin.js','plugin/interaction-preview.js','plugin/includes/interaction-preview.php','plugin/languages/live2d-show.pot','plugin/languages/live2d-show-en_US.po','plugin/languages/live2d-show-en_US.mo','plugin/languages/live2d-show-zh_CN.po','plugin/languages/live2d-show-zh_CN.mo','plugin/admin.css','plugin/characters.json','plugin/haru-assets.json',
               'plugin/usage-imported-resources.html','plugin/licenses/Framework-LICENSE.md']
        assets=json.loads((ROOT/'plugin/haru-assets.json').read_bytes())
        names += ['plugin/'+assets[key] for key in ['engine','loader','css']]
        names += ['plugin/shaders/'+name for name in SHADERS]
        for name in names:
            target=self.repo/name;target.parent.mkdir(parents=True,exist_ok=True)
            target.write_bytes((ROOT/name).read_bytes())
        # Fixture version is stable even when the real plugin advances.
        entry=self.repo/'plugin/live2d-show.php'
        entry.write_bytes(re.sub(rb'^(Version:\s*)\S+', rb'\g<1>3.5.0', entry.read_bytes(), flags=re.M))
        entry.write_bytes(re.sub(rb"(const\s+L2D_MASCOT_VERSION\s*=\s*')[^']+'", rb"\g<1>3.5.0'", entry.read_bytes(), count=1))
        entry.write_bytes(re.sub(rb"('version'=>)'[^']+'", rb"\g<1>'3.5.0'", entry.read_bytes(), count=1))

    def tearDown(self): self.temp.cleanup()

    def test_ignores_all_old_core_models_metadata_and_private_files(self):
        for name in ['plugin/vendor/core.js','plugin/haru/Haru.model3.json','plugin/haru/a.png',
                     'plugin/model_provenance.json','plugin/source-lock.json','plugin/backup.sql',
                     'plugin/haru/idle.motion3.json','build/secret.json']:
            target=self.repo/name;target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(b'NOT FOR RELEASE')
        report=package(self.repo,self.out)
        self.assertTrue(report['asset_free']);self.assertEqual(report['character_count'],0)
        self.assertTrue(report['public_release_ready'])
        self.assertFalse(report['release_decision']['official_certification'])
        self.assertNotIn('review_pending',report)
        for key in ['archive','source_archive']:
            path=self.out/report[key]['filename']
            self.assertEqual(digest(path.read_bytes()),report[key]['sha256'])
            with zipfile.ZipFile(path) as archive:
                for name in archive.namelist():
                    self.assertNotIn('LOCAL-CANDIDATE',name)
                    self.assertNotIn('release-candidate',name)
                    self.assertFalse(any(word in name for word in ['/vendor/','/haru/','model_provenance','source-lock','backup.sql','.png','.moc3','.model3.json','.motion3.json','.exp3.json']))
                self.assertTrue(any(name.endswith('includes/admin-import.php') for name in archive.namelist()))
                # Every local document/image link remains usable after either ZIP is extracted.
                paths=set(archive.namelist())
                for name in sorted(paths):
                    if not name.endswith('.md'):continue
                    text=archive.read(name).decode('utf-8')
                    links=re.findall(r'\]\(([^)\s]+)\)',text)
                    links+=re.findall(r'(?:src|srcset)="([^"]+)"',text)
                    for link in links:
                        if re.match(r'[a-z]+:',link) or link.startswith('#'):continue
                        target=link.split('#',1)[0]
                        resolved=posixpath.normpath(posixpath.join(posixpath.dirname(name),target))
                        self.assertIn(resolved,paths,f'{name}: broken local link {link}')

    def test_source_zip_repackages_without_binary_assets(self):
        first=package(self.repo,self.out)
        with zipfile.ZipFile(self.out/first['source_archive']['filename']) as archive:
            for name in ['tools/ci_browser_sources.py', 'tests/test_ci_browser.py']:
                self.assertEqual(archive.read('wordpress-live2d-mascot/' + name), (self.repo/name).read_bytes())
        with zipfile.ZipFile(self.out/first['archive']['filename']) as archive:
            self.assertFalse(any('/tools/' in name or '/tests/' in name for name in archive.namelist()))
        extracted=Path(self.temp.name)/'source'
        with zipfile.ZipFile(self.out/first['source_archive']['filename']) as archive:archive.extractall(extracted)
        repo=extracted/'wordpress-live2d-mascot'
        output=extracted/'repacked'
        result=subprocess.run([sys.executable,str(repo/'tools/package_release.py'),'--out',str(output)],cwd=repo,capture_output=True,text=True)
        self.assertEqual(result.returncode,0,result.stderr)
        second=json.loads((output/'release-manifest.json').read_bytes())
        self.assertEqual(first['archive']['sha256'],second['archive']['sha256'])
        self.assertEqual(first['source_archive']['sha256'],second['source_archive']['sha256'])

    def test_dirty_manifest_registry_hash_and_source_fail_closed(self):
        assets_path=self.repo/'plugin/haru-assets.json';old=assets_path.read_bytes()
        assets=json.loads(old);assets['core']='vendor/core.js';assets_path.write_text(json.dumps(assets))
        with self.assertRaises(ValueError):package(self.repo,self.out)
        assets_path.write_bytes(old)
        (self.repo/'plugin/characters.json').write_text('{"haru":{}}')
        with self.assertRaises(ValueError):package(self.repo,self.out)
        (self.repo/'plugin/characters.json').write_text('{}')
        loader=self.repo/'plugin'/assets['loader'];original=loader.read_bytes();loader.write_bytes(b'changed')
        with self.assertRaises(ValueError):package(self.repo,self.out)
        loader.write_bytes(original);(self.repo/'src/style.css').write_bytes(b'changed')
        with self.assertRaises(ValueError):package(self.repo,self.out)
        self.assertFalse(self.out.exists())

    def test_packaging_rejects_stale_readable_loader(self):
        source = self.repo/'src/loader.js'
        source.write_bytes(source.read_bytes()+b'\n// changed after the build\n')
        with self.assertRaisesRegex(ValueError, 'Loader source'):
            package(self.repo,self.out)

    def test_packaging_rejects_stale_loader_dependency(self):
        source = self.repo/'src/resources.ts'
        source.write_bytes(source.read_bytes()+b'\n// changed after build\n')
        with self.assertRaisesRegex(ValueError, 'Loader source'):
            package(self.repo,self.out)

    def test_packaging_accepts_bannered_minified_css_and_rejects_stale_or_tampered_css(self):
        source_path = self.repo/'src/style.css'
        source_bytes = source_path.read_bytes()
        compiled_body = b'.mascot-min{display:block}\n'
        minified = css_banner(source_bytes, compiled_body) + compiled_body
        css_name = 'haru-css-' + digest(minified)[:12] + '.css'
        (self.repo/'plugin'/css_name).write_bytes(minified)
        assets_path = self.repo/'plugin/haru-assets.json'
        assets = json.loads(assets_path.read_bytes())
        assets['css'] = css_name
        assets_path.write_text(json.dumps(assets))
        report = package(self.repo, self.out)
        self.assertEqual(report['version'], '3.5.0')
        shutil.rmtree(self.out)
        # Tampered compiled body fails offline verification.
        tampered = css_banner(source_bytes, compiled_body) + b'.tampered{}'
        tampered_name = 'haru-css-' + digest(tampered)[:12] + '.css'
        (self.repo/'plugin'/tampered_name).write_bytes(tampered)
        assets['css'] = tampered_name
        assets_path.write_text(json.dumps(assets))
        with self.assertRaisesRegex(ValueError, 'CSS source'):
            package(self.repo, self.out)
        # Stale src/style.css after build fails offline verification.
        assets['css'] = css_name
        assets_path.write_text(json.dumps(assets))
        source_path.write_bytes(source_bytes + b'\n/* changed after build */\n')
        with self.assertRaisesRegex(ValueError, 'CSS source'):
            package(self.repo, self.out)

    def test_symlink_missing_shader_and_existing_output_refused(self):
        target=self.repo/'plugin/shaders'/SHADERS[0];old=target.read_bytes();target.unlink()
        with self.assertRaises(ValueError):package(self.repo,self.out)
        target.symlink_to(self.repo/'README.md')
        with self.assertRaises(ValueError):package(self.repo,self.out)
        target.unlink();target.write_bytes(old)
        self.out.mkdir()
        with self.assertRaises(FileExistsError):package(self.repo,self.out)
        with self.assertRaises(ValueError):package(self.repo,self.repo/'plugin/out')
        with self.assertRaises(ValueError):package(self.repo,self.repo/'build/../plugin/escaped-out')


if __name__ == '__main__':unittest.main()
