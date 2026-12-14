#!/usr/bin/env python3
"""Create the maintainer-approved asset-free plugin release. Never reads Core or model directories."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import re
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
SHADERS = ('fragshadersrcalphablend.frag', 'fragshadersrccolorblend.frag',
           'fragshadersrccopy.frag', 'fragshadersrcmaskinvertedpremultipliedalpha.frag',
           'fragshadersrcmaskpremultipliedalpha.frag', 'fragshadersrcpremultipliedalpha.frag',
           'fragshadersrcpremultipliedalphablend.frag', 'fragshadersrcsetupmask.frag',
           'vertshadersrc.vert', 'vertshadersrcblend.vert', 'vertshadersrccopy.vert',
           'vertshadersrcmasked.vert', 'vertshadersrcsetupmask.vert')
VERSION_PATTERN = r'(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:alpha|beta|rc)\.[1-9]\d*)?'
NOTICE = (
    'WordPress Live2D Mascot {version} — asset-free distribution\n'
    'Repository: https://github.com/wzf2000/wordpress-live2d-mascot\n'
    'No Cubism Core, models, textures, motions, expressions or sample catalogs are bundled.\n'
    'Administrators obtain supported resources from the official sources themselves.\n'
    'public_release_ready records the maintainer distribution boundary, not official\n'
    'certification or a grant of third-party rights. See LICENSE and DISTRIBUTION.md.\n'
    'CI verifies synthetic fixtures and resource-free packaging only; it does not\n'
    'perform real Core/model rendering, visual or licensing acceptance.\n'
)


def plugin_version(repo, expected=None):
    raw = read(Path(repo) / 'plugin', 'live2d-show.php')
    matches = re.findall(rb'^Version:\s*(\S+)\s*$', raw, re.M)
    if len(matches) != 1:
        raise ValueError('Expected exactly one plugin Version header')
    version = matches[0].decode('ascii')
    frontend = re.findall(rb"\$config\s*=\s*\[\s*'version'\s*=>\s*'([^']+)'", raw)
    if len(frontend) != 1 or frontend[0] != matches[0]:
        raise ValueError('Frontend config.version must occur once and match the PHP plugin Version header')
    const_ver = re.findall(rb"\bconst\s+L2D_MASCOT_VERSION\s*=\s*'([^']+)'\s*;", raw)
    if len(const_ver) != 1 or const_ver[0] != matches[0]:
        raise ValueError('L2D_MASCOT_VERSION constant must occur once and match the PHP plugin Version header')
    if not re.fullmatch(VERSION_PATTERN, version):
        raise ValueError('Invalid plugin version')
    if expected is not None and (not re.fullmatch(VERSION_PATTERN, expected) or expected != version):
        raise ValueError('Requested version differs from PHP plugin version')
    return version



def digest(data):
    return hashlib.sha256(data).hexdigest()


def loader_banner(source, resources, body):
    # Offline source packages can detect a stale source or bundle without installing Node.
    return f'/* src/loader.js {digest(source)}; src/resources.ts {digest(resources)}; compiled JS {digest(body)} */\n'.encode('ascii')


def css_banner(source, body):
    return f'/* src/style.css {digest(source)}; compiled CSS {digest(body)} */\n'.encode('ascii')


def encoded(value):
    return json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False).encode('utf-8')


def checked(path):
    path = Path(path).absolute()
    for part in (path, *path.parents):
        if part.is_symlink():
            raise ValueError('Symlink refused: ' + part.name)
    return path.resolve(strict=False)


def read(root, name):
    if not re.fullmatch(r'[A-Za-z0-9_./-]+', name) or any(p in ('', '.', '..') for p in name.split('/')):
        raise ValueError('Unsafe path')
    path = checked(root / name)
    if not path.is_file():
        raise ValueError('Missing file: ' + name)
    return path.read_bytes()


def collect(repo, expected_version=None, source_sha=None):
    repo = checked(repo)
    plugin = repo / 'plugin'
    version = plugin_version(repo, expected_version)
    if source_sha is not None and not re.fullmatch(r'[0-9a-f]{40}', source_sha):
        raise ValueError('Invalid source commit')
    notice = NOTICE.format(version=version).encode('utf-8')
    assets = json.loads(read(plugin, 'haru-assets.json'))
    if set(assets) != {'engine', 'loader', 'css', 'shaders', 'terms'}:
        raise ValueError('Asset-free manifest must not contain Core/model or unknown fields')
    if assets['shaders'] != 'shaders/' or assets['terms'] != 'usage-imported-resources.html':
        raise ValueError('Unexpected shader/terms entry')
    files = {name: read(plugin, name) for name in (
        'live2d-show.php', 'includes/admin-import.php','includes/admin-task.php','includes/admin-settings.php','includes/admin-lifecycle.php','includes/admin-diagnostics.php','includes/admin-thumbnail.php','includes/admin-mobile.php','includes/admin-inventory.php','includes/admin-recovery.php','includes/admin-listing.php','includes/admin-readiness.php','includes/interaction-settings.php','includes/interaction-transfer.php','includes/hit-settings.php','includes/account-preferences.php','includes/capture-settings.php','includes/i18n.php','admin.js','interaction-preview.js','includes/interaction-preview.php','languages/live2d-show.pot','languages/live2d-show-en_US.po','languages/live2d-show-en_US.mo','languages/live2d-show-zh_CN.po','languages/live2d-show-zh_CN.mo','admin.css', 'characters.json', 'haru-assets.json',
        'usage-imported-resources.html', 'licenses/Framework-LICENSE.md')}
    if json.loads(files['characters.json']) != {}:
        raise ValueError('Shipped registry must be empty')
    for key, extension in [('engine', 'js'), ('loader', 'js'), ('css', 'css')]:
        name = assets[key]
        match = re.fullmatch(r'haru-' + key + r'-([0-9a-f]{12})\.' + extension, name)
        if not match:
            raise ValueError('Invalid current asset name')
        data = read(plugin, name)
        if digest(data)[:12] != match.group(1):
            raise ValueError('Asset filename hash mismatch')
        files[name] = data
    source_loader = read(repo, 'src/loader.js')
    loader = files[assets['loader']]
    if loader != source_loader:
        first, newline, body = loader.partition(b'\n')
        if not body or first + newline != loader_banner(source_loader, read(repo, 'src/resources.ts'), body):
            raise ValueError('Loader source or compiled body mismatch')
    source_css = read(repo, 'src/style.css')
    css = files[assets['css']]
    if css != source_css:
        first, newline, body = css.partition(b'\n')
        if not body or first + newline != css_banner(source_css, body):
            raise ValueError('CSS source or compiled body mismatch')
    for name in SHADERS:
        files['shaders/' + name] = read(plugin, 'shaders/' + name)
    for source, dest in [('LICENSE','LICENSE'), ('COPYING','COPYING'),
                         ('README.md','README.md'), ('docs/DISTRIBUTION.md','DISTRIBUTION.md'), ('docs/DISTRIBUTION.md','docs/DISTRIBUTION.md'), ('docs/INTERACTIONS.md','docs/INTERACTIONS.md'), ('docs/index.md', 'docs/index.md'), ('docs/INSTALL.md', 'docs/INSTALL.md'), ('docs/TROUBLESHOOTING.md', 'docs/TROUBLESHOOTING.md'), ('docs/DEVELOPMENT.md', 'docs/DEVELOPMENT.md'), ('docs/assets/hero.svg', 'docs/assets/hero.svg'), ('docs/assets/reading-flow.svg', 'docs/assets/reading-flow.svg'), ('docs/assets/hero-small.svg', 'docs/assets/hero-small.svg'), ('docs/assets/reading-flow-small.svg', 'docs/assets/reading-flow-small.svg'), ('docs/DEVICE_SAMPLING.md', 'docs/DEVICE_SAMPLING.md')]:
        files[dest] = read(repo, source)
    source = {name: read(repo, name) for name in (
        'build.py', 'package.json', 'package-lock.json', 'LICENSE', 'COPYING', 'README.md',
        'docs/DISTRIBUTION.md', 'docs/INTERACTIONS.md', 'docs/index.md', 'docs/INSTALL.md', 'docs/TROUBLESHOOTING.md', 'docs/DEVELOPMENT.md', 'docs/assets/hero.svg', 'docs/assets/reading-flow.svg', 'docs/assets/hero-small.svg', 'docs/assets/reading-flow-small.svg', 'tools/package_release.py', 'tests/test_release_package.py',
        'tests/test_importer.py', 'tests/wordpress-fixture.php','tools/wordpress-integration.py','tests/release-smoke.cjs', 'tests/test_release_pipeline.py',
        'tools/ci.py','tools/ci_browser_sources.py','tests/test_ci_browser.py','tests/test_admin_interactions.py','tests/admin-preview-browser.cjs','tests/admin-recovery-browser.cjs','tests/resource-timing.cjs', 'tools/verify_release.py','tools/diagnostic_samples.py','tests/test_diagnostic_samples.py','docs/DEVICE_SAMPLING.md','tools/translations.py','tests/test_admin_inventory.py','tests/test_admin_recovery.py','tests/test_admin_task.py','tests/admin-ui.cjs','tests/frontend-browser.cjs','tests/dialogue-browser.cjs','tests/movement-browser.cjs','tests/account-browser.cjs','tests/selection-browser.cjs','tests/capture-browser.cjs','tests/test_interaction_settings.py','tests/browser/fixture.cjs','tests/browser/synthetic-engine.js')}
    for path in sorted(checked(repo / 'src').rglob('*')):
        checked(path)
        if path.is_dir():
            continue
        relative = path.relative_to(repo).as_posix()
        allowed = relative in {'src/engine.ts','src/resources.ts','src/loader.js','src/style.css'} or relative.startswith('src/framework/') and path.suffix == '.ts'
        if not path.is_file() or not allowed:
            raise ValueError('Unexpected source entry')
        name = path.relative_to(repo).as_posix()
        source[name] = read(repo, name)
    if not any(name.startswith('src/framework/') for name in source):
        raise ValueError('Framework source missing')
    # Source ZIP is self-contained for rebuilding/repackaging, with the same asset-free plugin.
    source.update({'plugin/' + name: data for name, data in files.items()})
    files['DISTRIBUTION-NOTICE.txt'] = notice
    source['DISTRIBUTION-NOTICE.txt'] = notice
    manifest = {'schema_version':2, 'version':version, 'edition':'administrator-import',
                'asset_free':True, 'character_count':0, 'includes_core':False,
                'public_release_ready':True,
                'release_decision':{'authority':'maintainer','distribution_basis_date':'2026-10-08',
                                    'basis':'Supplied licensing reply and exclusion of Core/model assets',
                                    'official_certification':False},
                'engine_source_correspondence':'Requires separate fixed-esbuild 0.25.12 rebuild/hash check',
                'files':[{'path':name,'sha256':digest(data),'bytes':len(data)}
                         for name,data in sorted(files.items())]}
    if source_sha is not None:
        manifest['source_commit'] = source_sha
    return files, source, manifest


def write_zip(path, prefix, files):
    with zipfile.ZipFile(path, 'w') as archive:
        for name,data in sorted(files.items()):
            info = zipfile.ZipInfo(prefix + name, (1980,1,1,0,0,0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            archive.writestr(info,data)
    with zipfile.ZipFile(path) as archive:
        if archive.testzip() is not None or len(archive.infolist()) != len(files):
            raise ValueError('ZIP verification failed')
        for name,data in files.items():
            if archive.read(prefix+name) != data:
                raise ValueError('ZIP byte verification failed')
    return {'filename':path.name, 'sha256':digest(path.read_bytes()), 'bytes':path.stat().st_size}


def package(repo, output, expected_version=None, source_sha=None):
    files, source, manifest = collect(repo, expected_version, source_sha)
    version = manifest['version']
    out = checked(output)
    plugin = checked(Path(repo) / 'plugin')
    if out == plugin or plugin in out.parents:
        raise ValueError('Output must be outside plugin')
    out.mkdir(parents=True,exist_ok=False)
    files['release.json'] = encoded(manifest)
    manifest['archive'] = write_zip(out / f'wordpress-live2d-mascot-{version}.zip', 'live2d-show/', files)
    manifest['source_archive'] = write_zip(out / f'wordpress-live2d-mascot-{version}-source.zip', 'wordpress-live2d-mascot/', source)
    manifest['source_files'] = [{'path':name,'sha256':digest(data)} for name,data in sorted(source.items())]
    (out/'release-manifest.json').write_bytes(encoded(manifest))
    (out/'DISTRIBUTION-NOTICE.txt').write_bytes(NOTICE.format(version=version).encode('utf-8'))
    (out/'SHA256SUMS').write_text(''.join(f'{manifest[key]["sha256"]}  {manifest[key]["filename"]}\n'
                                        for key in ('archive','source_archive')))
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--version', help='Require exact match with plugin PHP header')
    parser.add_argument('--source-sha', help='Bind archive manifest to this full Git commit')
    parser.add_argument('--repo-root',type=Path,default=ROOT)
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    parser.add_argument('--out',type=Path,default=ROOT/'build'/('package-'+stamp))
    args = parser.parse_args()
    try:
        result=package(args.repo_root,args.out,args.version,args.source_sha)
    except (ValueError,OSError,TypeError,KeyError) as e:
        print('Package refused: '+str(e),file=sys.stderr)
        return 1
    print(json.dumps({key:result[key] for key in ('archive','source_archive','asset_free','public_release_ready')},indent=2))
    return 0


if __name__ == '__main__':
    sys.exit(main())
