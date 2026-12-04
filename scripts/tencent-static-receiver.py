#!/usr/bin/env python3
"""Root-owned, forced-command SSH receiver. Never executes publication contents."""
import gzip
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import uuid

BASE = Path('/opt/gallery-static')
DOMAIN = 'topconf-paper-figure-gallery.cn'
PROBES = ('index.html', 'forge/index.html', 'forge/step3-model-catalog.mjs')


def require(condition, message):
    if not condition:
        raise ValueError(message)


def safe_path(name):
    require(isinstance(name, str) and name and len(name) <= 1000, 'invalid path')
    require(not any(ord(c) < 32 for c in name) and '\\' not in name, 'invalid path characters')
    path = PurePosixPath(name)
    require(not path.is_absolute() and all(p not in ('', '.', '..') for p in name.split('/')), 'unsafe path')
    return name


def sha(path):
    with open(path, 'rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def tree_hash(entries):
    return hashlib.sha256(json.dumps(entries, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def validate_manifest(manifest):
    entries = manifest['entries']
    require(isinstance(entries, list) and 0 < len(entries) <= 100000, 'invalid file count')
    seen = set()
    for entry in entries:
        name = safe_path(entry['path'])
        require(name not in seen, 'duplicate path')
        seen.add(name)
        require(isinstance(entry['bytes'], int) and 0 <= entry['bytes'] <= 2**31, 'invalid size')
        require(re.fullmatch('[0-9a-f]{64}', entry['sha256']) is not None, 'invalid hash')
    require(entries == sorted(entries, key=lambda x: x['path']), 'unsorted manifest')
    require(sum(e['bytes'] for e in entries) <= 4 * 2**30, 'publication too large')
    require(all(name in seen for name in PROBES), 'missing essential site files')
    require(not any(name + suffix in seen for name in seen for suffix in ('.gz', '.br')), 'compressed path collision')
    require(manifest['tree'] == tree_hash(entries), 'manifest tree mismatch')
    for field in ('deployment', 'run', 'artifact'):
        require(isinstance(manifest[field], int) and manifest[field] > 0, 'invalid publication identity')
    require(re.fullmatch('[0-9a-f]{40}', manifest['commit']) is not None, 'invalid commit')
    require(re.fullmatch('sha256:[0-9a-f]{64}', manifest['artifactDigest']) is not None, 'invalid artifact digest')
    return {e['path']: e for e in entries}


def read_state(base):
    return json.loads((base / 'state/current.json').read_text())


def actual_entries(root, entries):
    result = []
    for entry in entries:
        path = root / safe_path(entry['path'])
        require(path.is_file() and not path.is_symlink(), 'missing/unsafe existing file: ' + entry['path'])
        result.append({'path': entry['path'], 'bytes': path.stat().st_size, 'sha256': sha(path)})
    return result


def inventory(base):
    state = read_state(base)
    entries = actual_entries((base / 'current').resolve(strict=True), state['entries'])
    return {'receipt': {k: v for k, v in state.items() if k != 'entries'}, 'entries': entries,
            'verified': entries == state['entries'], 'tree': tree_hash(entries)}


def check_http(root, manifest):
    entries = {e['path']: e for e in manifest['entries']}
    for name in PROBES:
        # Test the origin through the real HTTPS vhost, including cached gzip sidecars.
        for encoding in ('identity', 'gzip'):
            result = subprocess.run(['curl', '--noproxy', '*', '--fail', '--silent', '--show-error',
                '--max-time', '30', '--resolve', DOMAIN + ':443:127.0.0.1',
                '-H', 'Accept-Encoding: ' + encoding, 'https://' + DOMAIN + '/' + name],
                check=True, capture_output=True)
            data = result.stdout
            if data.startswith(b'\x1f\x8b'):
                data = gzip.decompress(data)
            require(hashlib.sha256(data).hexdigest() == entries[name]['sha256'], 'HTTPS content mismatch: ' + name)


def activate(base, release, manifest, health=check_http):
    link = base / ('.switch-' + uuid.uuid4().hex)
    old = (base / 'current').resolve(strict=True)
    link.symlink_to(release)
    os.replace(link, base / 'current')
    try:
        health(release, manifest)
        state = base / 'state'
        state.mkdir(exist_ok=True)
        temporary = state / (uuid.uuid4().hex + '.json')
        temporary.write_text(json.dumps(manifest, sort_keys=True))
        os.replace(temporary, state / 'current.json')
    except BaseException:
        link.symlink_to(old)
        os.replace(link, base / 'current')
        raise


def deploy(base, stream, health=check_http):
    previous = read_state(base)
    current = (base / 'current').resolve(strict=True)
    with tarfile.open(fileobj=stream, mode='r|') as archive:
        members = iter(archive)
        first = next(members, None)
        require(first is not None and first.name == 'manifest.json' and first.isfile() and first.size < 32 * 2**20,
                'manifest must be first regular file')
        manifest = json.load(archive.extractfile(first))
        desired = validate_manifest(manifest)
        require(manifest['deployment'] >= previous['deployment'], 'refusing stale deployment')
        require(manifest['deployment'] != previous['deployment'] or
                all(manifest[k] == previous.get(k) for k in ('run', 'artifact', 'tree', 'commit', 'artifactDigest')),
                'conflicting deployment identity')
        releases = base / 'releases'
        releases.mkdir(exist_ok=True)
        stage = Path(tempfile.mkdtemp(prefix='.incoming-', dir=releases))
        stage.chmod(0o755)
        try:
            reusable = set()
            previous_paths = {e['path'] for e in previous['entries']}
            for name, entry in desired.items():
                old = current / name
                if name in previous_paths and old.is_file() and not old.is_symlink() and sha(old) == entry['sha256']:
                    reusable.add(name)
            received = set()
            for member in members:
                require(member.isfile() and member.name.startswith('files/'), 'only regular delta files accepted')
                name = safe_path(member.name[6:])
                require(name in desired and name not in received and name not in reusable, 'unexpected delta file')
                require(member.size == desired[name]['bytes'], 'delta size mismatch')
                dest = stage / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(member) as source, open(dest, 'xb') as target:
                    shutil.copyfileobj(source, target)
                require(sha(dest) == desired[name]['sha256'], 'delta hash mismatch')
                dest.chmod(0o644)
                received.add(name)
            require(received | reusable == set(desired), 'incomplete delta')
            for name in reusable:
                dest = stage / name
                dest.parent.mkdir(parents=True, exist_ok=True)
                os.link(current / name, dest)
                # Keep compression only when the corresponding original bytes are unchanged.
                for suffix in ('.br', '.gz'):
                    source = current / (name + suffix)
                    if source.is_file() and not source.is_symlink():
                        os.link(source, stage / (name + suffix))
            for name, entry in desired.items():
                dest = stage / name
                if dest.suffix in ('.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt') and 1024 <= entry['bytes'] <= 8 * 2**20:
                    compressed = stage / (name + '.gz')
                    if not compressed.exists():
                        compressed.write_bytes(gzip.compress(dest.read_bytes(), compresslevel=6, mtime=0))
            require(actual_entries(stage, manifest['entries']) == manifest['entries'], 'final integrity mismatch')
            release = releases / ('pages-' + str(manifest['deployment']) + '-' + uuid.uuid4().hex[:8])
            stage.rename(release)
            activate(base, release, manifest, health)
            return {'status': 'synchronized', 'deployment': manifest['deployment'], 'run': manifest['run'],
                    'tree': manifest['tree'], 'verifiedFiles': len(desired), 'uploadedFiles': len(received)}
        finally:
            if stage.exists():
                shutil.rmtree(stage)


def main():
    import fcntl
    require(len(sys.argv) == 2 and sys.argv[1] in ('inventory', 'deploy'), 'command must be inventory or deploy')
    with open(BASE / '.sync.lock', 'a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        result = inventory(BASE) if sys.argv[1] == 'inventory' else deploy(BASE, sys.stdin.buffer)
        print(json.dumps(result, sort_keys=True))


if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        print('Static sync rejected: ' + str(error), file=sys.stderr)
        sys.exit(1)
