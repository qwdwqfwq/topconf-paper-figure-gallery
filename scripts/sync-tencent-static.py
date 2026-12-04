#!/usr/bin/env python3
"""Mirror the latest successful Pages artifact, never the repository working tree."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import tempfile
import urllib.parse
import urllib.request
import zipfile

spec = importlib.util.spec_from_file_location('receiver', Path(__file__).with_name('tencent-static-receiver.py'))
receiver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(receiver)
REPO = 'qwdwqfwq/topconf-paper-figure-gallery'
API = 'https://api.github.com/repos/' + REPO


def api(path):
    request = urllib.request.Request(API + path, headers={
        'Authorization': 'Bearer ' + os.environ['GH_TOKEN'], 'Accept': 'application/vnd.github+json'})
    with urllib.request.urlopen(request, timeout=90) as response:
        return json.load(response)


def published():
    # Failed/queued deployments may be newer than the most recent successful publication.
    for page in range(1, 11):
        deployments = api('/deployments?environment=github-pages&per_page=100&page=' + str(page))
        for deployment in deployments:
            statuses = api('/deployments/' + str(deployment['id']) + '/statuses?per_page=100')
            success = next((s for s in statuses if s['state'] == 'success'), None)
            if success is None:
                continue
            match = re.fullmatch(r'https://github.com/' + REPO + r'/actions/runs/(\d+)(?:/job/\d+)?', success['log_url'])
            receiver.require(match is not None, 'unrecognized successful deployment run URL')
            run = api('/actions/runs/' + match[1])
            receiver.require(run['conclusion'] == 'success' and run['head_branch'] == 'main' and
                run['head_repository']['full_name'] == REPO and run['head_sha'] == deployment['sha'],
                'publication is not a successful trusted main run')
            artifacts = api('/actions/runs/' + match[1] + '/artifacts?per_page=100')['artifacts']
            # Expired artifact metadata still identifies an already synchronized release.
            # A changed release always needs a downloadable artifact and otherwise fails closed.
            matches = [a for a in artifacts if a['name'] == 'github-pages']
            receiver.require(len(matches) == 1, 'successful publication artifact missing or ambiguous')
            return {'deployment': deployment['id'], 'run': run['id'], 'commit': run['head_sha'],
                    'artifact': matches[0]['id'], 'artifactDigest': matches[0]['digest']}
        if len(deployments) < 100:
            break
    raise ValueError('no successful Pages deployment found')


def unpack(zip_path, dest):
    # Only the Pages tar, with bounded regular files/directories. Never extract links or execute files.
    with zipfile.ZipFile(zip_path) as outer:
        receiver.require(outer.namelist() == ['artifact.tar'], 'unexpected Pages zip contents')
        receiver.require(outer.getinfo('artifact.tar').file_size <= 5 * 2**30, 'tar too large')
        tar_path = dest.parent / 'artifact.tar'
        with outer.open('artifact.tar') as source, open(tar_path, 'wb') as target:
            import shutil
            shutil.copyfileobj(source, target)
    entries, seen, total = [], set(), 0
    with tarfile.open(tar_path) as archive:
        for member in archive:
            name = member.name.removeprefix('./')
            if member.isdir():
                if name not in ('', '.'):
                    receiver.safe_path(name.rstrip('/'))
                continue
            receiver.require(member.isfile(), 'links/special files forbidden')
            name = receiver.safe_path(name)
            receiver.require(name not in seen and len(seen) < 100000 and member.size <= 2**31, 'invalid artifact member')
            seen.add(name)
            total += member.size
            receiver.require(total <= 4 * 2**30, 'site too large')
            target = dest / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(member) as source, open(target, 'xb') as output:
                import shutil
                shutil.copyfileobj(source, output)
            entries.append({'path': name, 'bytes': member.size, 'sha256': receiver.sha(target)})
    tar_path.unlink()
    return sorted(entries, key=lambda entry: entry['path'])


def write_delta(path, manifest, site, inventory):
    old = {e['path']: e for e in inventory['entries']}
    with tarfile.open(path, 'w') as archive:
        import io
        data = json.dumps(manifest).encode()
        info = tarfile.TarInfo('manifest.json')
        info.size = len(data)
        archive.addfile(info, io.BytesIO(data))
        for entry in manifest['entries']:
            if old.get(entry['path']) != entry:
                archive.add(site / entry['path'], arcname='files/' + entry['path'], recursive=False)


def main():
    with tempfile.TemporaryDirectory(prefix='tencent-pages-') as directory:
        work = Path(directory)
        key = work / 'id_ed25519'
        key.write_text(os.environ.pop('TENCENT_STATIC_SSH_KEY').strip() + '\n')
        key.chmod(0o600)
        ssh = ['ssh', '-i', str(key), '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
               '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=15',
               '-o', 'UserKnownHostsFile=' + str(Path(__file__).resolve().parents[1] / '.github/tencent-known-hosts'),
               'gallery-publish@111.229.41.153']
        def remote(command, stream=None):
            result = subprocess.run(ssh + [command], stdin=stream, capture_output=True, check=False, timeout=900)
            receiver.require(result.returncode == 0, 'Tencent receiver failed: ' + result.stderr.decode(errors='replace')[:1000])
            return json.loads(result.stdout)
        publication = published()
        inventory = remote('inventory')
        receipt = inventory['receipt']
        if inventory['verified'] and all(receipt.get(k) == v for k, v in publication.items()):
            result = {'status': 'already synchronized', **publication, 'tree': inventory['tree'],
                      'verifiedFiles': len(inventory['entries'])}
        else:
            artifact = work / 'pages.zip'
            # curl follows the temporary signed download URL without forwarding Authorization cross-host.
            subprocess.run(['curl', '--fail', '--silent', '--show-error', '--location', '--retry', '3',
                '--max-time', '900', '--config', '-', '--output', str(artifact),
                API + '/actions/artifacts/' + str(publication['artifact']) + '/zip'],
                input='header = "Authorization: Bearer ' + os.environ['GH_TOKEN'] + '"\n',
                text=True, check=True, capture_output=True)
            receiver.require('sha256:' + receiver.sha(artifact) == publication['artifactDigest'], 'download digest mismatch')
            site = work / 'site'
            site.mkdir()
            entries = unpack(artifact, site)
            manifest = {**publication, 'entries': entries, 'tree': receiver.tree_hash(entries)}
            receiver.validate_manifest(manifest)
            # Recheck immediately before uploading, so an older queued run cannot overwrite a new publication.
            receiver.require(published() == publication, 'Pages changed during download; rerun sync')
            delta = work / 'delta.tar'
            write_delta(delta, manifest, site, inventory)
            with open(delta, 'rb') as stream:
                result = remote('deploy', stream)
            final = remote('inventory')
            receiver.require(final['verified'] and final['tree'] == manifest['tree'], 'post-deploy inventory mismatch')
        output = json.dumps(result, indent=2)
        print(output)
        if os.environ.get('GITHUB_STEP_SUMMARY'):
            with open(os.environ['GITHUB_STEP_SUMMARY'], 'a') as summary:
                summary.write('### Tencent static publication\n\n```json\n' + output + '\n```\n')
        Path(os.environ.get('RUNNER_TEMP', directory), 'tencent-sync-result.json').write_text(output)


if __name__ == '__main__':
    main()
