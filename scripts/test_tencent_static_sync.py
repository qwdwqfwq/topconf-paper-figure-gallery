import gzip
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch
import zipfile

spec = importlib.util.spec_from_file_location('sync', Path(__file__).with_name('sync-tencent-static.py'))
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)
receiver = sync.receiver


def entries(root, names):
    return sorted([{'path': name, 'bytes': (root / name).stat().st_size,
                    'sha256': receiver.sha(root / name)} for name in names], key=lambda e: e['path'])


def manifest(root, names, deployment):
    files = entries(root, names)
    return {'deployment': deployment, 'run': 10, 'artifact': 20, 'commit': 'a' * 40,
            'artifactDigest': 'sha256:' + 'b' * 64, 'entries': files, 'tree': receiver.tree_hash(files)}


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)

    def site(self, directory, text):
        directory.mkdir(parents=True)
        for name in receiver.PROBES:
            target = directory / name
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text if name.endswith('.mjs') else 'unchanged frozen page')
        return directory

    def setup_release(self):
        old = self.site(self.base / 'releases/old', 'old catalog')
        (self.base / 'current').symlink_to(old, target_is_directory=True)
        state = self.base / 'state'
        state.mkdir()
        data = manifest(old, receiver.PROBES, 1)
        (state / 'current.json').write_text(json.dumps(data))
        return old, data

    def delta(self, old_manifest, new_manifest, site):
        delta = self.base / 'delta.tar'
        sync.write_delta(delta, new_manifest, site, {'entries': old_manifest['entries']})
        return delta

    def test_delta_preserves_frozen_bytes_and_discards_stale_compression(self):
        old, previous = self.setup_release()
        catalog = receiver.PROBES[2]
        (old / (catalog + '.br')).write_bytes(b'stale compressed catalog')
        (old / 'obsolete.txt').write_text('not in publication')
        site = self.site(self.base / 'site', 'new catalog' * 200)
        desired = manifest(site, receiver.PROBES, 2)
        with self.delta(previous, desired, site).open('rb') as stream:
            result = receiver.deploy(self.base, stream, health=lambda *_: None)
        current = (self.base / 'current').resolve()
        self.assertEqual(result['uploadedFiles'], 1)
        self.assertEqual((current / 'forge/index.html').read_bytes(), (old / 'forge/index.html').read_bytes())
        self.assertFalse((current / (catalog + '.br')).exists())
        self.assertEqual(gzip.decompress((current / (catalog + '.gz')).read_bytes()), (site / catalog).read_bytes())
        self.assertFalse((current / 'obsolete.txt').exists())
        self.assertTrue(receiver.inventory(self.base)['verified'])

    def test_health_failure_rolls_back_link_and_receipt(self):
        old, previous = self.setup_release()
        site = self.site(self.base / 'site', 'new catalog')
        desired = manifest(site, receiver.PROBES, 2)
        def failed(*_):
            raise ValueError('HTTP mismatch')
        with self.delta(previous, desired, site).open('rb') as stream:
            with self.assertRaisesRegex(ValueError, 'HTTP mismatch'):
                receiver.deploy(self.base, stream, health=failed)
        self.assertEqual((self.base / 'current').resolve(), old)
        self.assertEqual(receiver.read_state(self.base), previous)

    def test_stale_and_conflicting_publication_rejected(self):
        old, previous = self.setup_release()
        for deployment in (0, 1):
            desired = {**previous, 'deployment': deployment, 'commit': 'c' * 40}
            with self.delta(previous, desired, old).open('rb') as stream:
                with self.assertRaises(ValueError):
                    receiver.deploy(self.base, stream, health=lambda *_: None)
        self.assertEqual((self.base / 'current').resolve(), old)

    def test_inventory_detects_tampering_and_delta_repairs_it(self):
        old, previous = self.setup_release()
        site = self.site(self.base / 'site', 'old catalog')
        (old / receiver.PROBES[2]).write_text('tampered')
        inventory = receiver.inventory(self.base)
        self.assertFalse(inventory['verified'])
        delta = self.base / 'repair.tar'
        sync.write_delta(delta, previous, site, inventory)
        with delta.open('rb') as stream:
            result = receiver.deploy(self.base, stream, health=lambda *_: None)
        self.assertEqual(result['uploadedFiles'], 1)
        self.assertTrue(receiver.inventory(self.base)['verified'])

    def test_archive_rejects_traversal_and_links(self):
        for name, kind in (('../outside', tarfile.REGTYPE), ('link', tarfile.SYMTYPE)):
            raw = io.BytesIO()
            with tarfile.open(fileobj=raw, mode='w') as archive:
                item = tarfile.TarInfo(name)
                item.type = kind
                archive.addfile(item)
            zipped = self.base / 'pages.zip'
            with zipfile.ZipFile(zipped, 'w') as outer:
                outer.writestr('artifact.tar', raw.getvalue())
            with self.assertRaises(ValueError):
                sync.unpack(zipped, self.base / 'unpacked')
        self.assertFalse((self.base / 'outside').exists())

    def test_manifest_rejects_path_collision_and_wrong_tree(self):
        site = self.site(self.base / 'site', 'catalog')
        desired = manifest(site, receiver.PROBES, 2)
        with self.assertRaises(ValueError):
            receiver.validate_manifest({**desired, 'tree': '0' * 64})
        with self.assertRaises(ValueError):
            receiver.validate_manifest({**desired, 'entries': desired['entries'] * 2})
        for name in ('../x', '/x', 'a/../b', 'a\\b', 'a//b'):
            with self.assertRaises(ValueError):
                receiver.safe_path(name)

    def test_failed_newer_deployment_does_not_hide_successful_publication(self):
        def api(path):
            if path.startswith('/deployments?'):
                return [{'id': 3, 'sha': 'a' * 40}, {'id': 2, 'sha': 'a' * 40}]
            if path == '/deployments/3/statuses?per_page=100':
                return [{'state': 'failure'}]
            if path == '/deployments/2/statuses?per_page=100':
                return [{'state': 'success', 'log_url': 'https://github.com/' + sync.REPO + '/actions/runs/10/job/42'}]
            if path == '/actions/runs/10':
                return {'id': 10, 'conclusion': 'success', 'head_branch': 'main', 'head_sha': 'a' * 40,
                        'head_repository': {'full_name': sync.REPO}}
            if path == '/actions/runs/10/artifacts?per_page=100':
                return {'artifacts': [{'id': 20, 'name': 'github-pages', 'expired': False, 'digest': 'sha256:' + 'b' * 64}]}
            raise AssertionError(path)
        with patch.object(sync, 'api', api):
            self.assertEqual(sync.published()['deployment'], 2)


if __name__ == '__main__':
    unittest.main()
