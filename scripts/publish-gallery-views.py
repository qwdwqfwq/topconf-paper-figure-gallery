"""Publish the four gallery controls assets over the verified live Pages tree."""
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile
import urllib.request

SOURCE = 'f5c3fd3ef4d39b548c3db8983ba6715edd8a1195'
GALLERY = {'index.html', 'assets/app.js', 'assets/i18n_gallery.js', 'assets/style.css'}
PREVIOUS = {'run': 48785453465, 'deployment': 8471494468,
            'commit': 'bf42ab854620603a6c92f43aee032efe0f346994'}
PROOF_SHA256 = '653a1266c8e9648e09a9390bd9d7bd540551b25ab2f86e78d5cb5b244324c285'
BEFORE = '1b58ea15a95856baf3dc5642df017fae37b4b3b28170db70c0bf4c92c33db8f0'
AFTER = '6734d6b3417e5dbb2f9193ee9e0fe45b8995daa484a7e41098cdd87e7cdb0a0d'


TENCENT = '28b7cf2881e8479c4d560b68030ff2cd3c52ac56dcca3b87c7ef62a33608bbf8'
PPT_LIST = '36a3d8e545b0a0a621497af2f6df4d5c545ccaa967d2e294f11434079b1b5990'


def require(ok, message):
    if not ok:
        raise ValueError(message)


def digest(entries):
    return hashlib.sha256(json.dumps(entries, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def entry(name, data):
    return {'path': name, 'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest()}


def blob_id(data):
    return hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest()


def read_blob(proc, oid):
    proc.stdin.write(oid.encode() + b'\n')
    proc.stdin.flush()
    header = proc.stdout.readline().split()
    require(len(header) == 3 and header[1] == b'blob', 'missing blob ' + oid)
    data = proc.stdout.read(int(header[2]))
    require(proc.stdout.read(1) == b'\n' and blob_id(data) == oid, 'invalid blob ' + oid)
    return data


def tree_id(entries):
    # Include the old proof's metadata paths only in the proof, never in the public tar.
    with tempfile.TemporaryDirectory() as directory:
        env = dict(os.environ, GIT_INDEX_FILE=str(Path(directory).resolve() / 'index'))
        lines = ''.join('100644 blob {blob}\t{path}\n'.format(**e) for e in entries)
        subprocess.run(['git', 'update-index', '--index-info'], input=lines.encode(), env=env, check=True)
        return subprocess.check_output(['git', 'write-tree', '--missing-ok'], env=env).decode().strip()


def build(proof_path, output):
    raw = Path(proof_path).read_bytes()
    require(hashlib.sha256(raw).hexdigest() == PROOF_SHA256, 'unexpected publication proof')
    proof = json.loads(raw)
    entries = proof['entries']
    paths = {e['path']: e for e in entries}
    require(len(paths) == len(entries) == 3756 and all(e['mode'] == '100644' for e in entries),
            'unexpected proof entries')
    require(tree_id(entries) == proof['artifactTree'], 'previous proof tree mismatch')
    public = sorted(p for p in paths if not p.startswith('.github/'))
    require(len(public) == 3746 and sum(p.startswith('forge/') for p in public) == 150, 'unexpected scope')
    out = Path(output)
    out.mkdir()
    before, after = [], []
    # One historical overlay exists only in the published site. Never use the checkout's copy.
    url = 'https://topconf-paper-figure-gallery.cn/forge/index.html'
    overlay = subprocess.check_output(['curl', '--fail', '--silent', '--show-error', '--retry', '3',
                                       '--max-time', '60', '--max-filesize', '500000', url])
    require(blob_id(overlay) == paths['forge/index.html']['blob'], 'live overlay changed')
    with subprocess.Popen(['git', 'cat-file', '--batch'], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc, \
            tarfile.open(out / 'artifact.tar', 'x', format=tarfile.GNU_FORMAT) as archive:
        for name in public:
            obj = paths[name]
            data = overlay if name == 'forge/index.html' else read_blob(proc, obj['blob'])
            before.append(entry(name, data))
            if name in GALLERY:
                parent = subprocess.check_output(['git', 'rev-parse', SOURCE + '^:' + name]).decode().strip()
                require(obj['blob'] == parent, 'different live gallery base ' + name)
                data = subprocess.check_output(['git', 'show', SOURCE + ':' + name])
                obj['blob'] = blob_id(data)
            info = tarfile.TarInfo('./' + name)
            info.size = len(data)
            info.mode = 0o644
            archive.addfile(info, io.BytesIO(data))
    require(proc.returncode == 0 and digest(before) == BEFORE, 'previous bytes do not match Tencent receipt')
    # Verify the actual file to be uploaded, including all names, type, mode and byte counts.
    with tarfile.open(out / 'artifact.tar') as archive:
        for member in archive:
            require(member.isfile() and member.mode == 0o644 and member.name.startswith('./'), 'unsafe member')
            after.append(entry(member.name[2:], archive.extractfile(member).read()))
    require([e['path'] for e in after] == public and digest(after) == AFTER, 'incorrect final archive')
    changed = {a['path'] for a, b in zip(before, after) if a != b}
    require(changed == GALLERY, 'unexpected publication diff')
    result = dict(baseRun=PREVIOUS['run'], baseCommit=PREVIOUS['commit'], baseTree=proof['artifactTree'],
                  artifactTree=tree_id(entries), changedOnline=sorted(changed), unchangedFiles=len(entries)-4,
                  verifiedForgeFiles=150, unchangedPublicFiles=len(public)-4, allOtherPublishedBytesIdentical=True,
                  oldPublicTree=BEFORE, newPublicTree=AFTER, gallerySource=SOURCE)
    require(result['artifactTree'] == 'd7fe0a14da671a86e2378d5de19cfe08dc54e542', 'unexpected result tree')
    print(json.dumps(result, indent=2))
    (out / 'gallery-views-proof.json').write_text(json.dumps({**result, 'entries': entries}, indent=2) + '\n')


def api(path):
    request = urllib.request.Request('https://api.github.com/repos/qwdwqfwq/topconf-paper-figure-gallery/' + path,
                                     headers={'Authorization': 'Bearer ' + os.environ['GH_TOKEN']})
    with urllib.request.urlopen(request, timeout=45) as response:
        return json.load(response)


def check_base():
    require(os.environ['GITHUB_REF'] == 'refs/heads/main' and
            api('git/ref/heads/main')['object']['sha'] == os.environ['GITHUB_SHA'], 'main has moved')
    for d in api('deployments?environment=github-pages&per_page=15'):
        statuses = api('deployments/%d/statuses?per_page=100' % d['id'])
        success = next((s for s in statuses if s['state'] == 'success'), None)
        if success:
            require(d['id'] == PREVIOUS['deployment'] and d['sha'] == PREVIOUS['commit'] and
                    '/runs/%d/' % PREVIOUS['run'] in success['log_url'] + '/', 'Pages base has changed')
            break
    else:
        raise ValueError('no successful Pages publication found')
    receipt = tencent_receipt()
    require(all(receipt.get(k) == v for k, v in PREVIOUS.items()) and
            receipt['tencentGalleryOverlay']['pagesTree'] == BEFORE, 'Tencent upstream has changed')
    print('Verified previous Pages deployment and the separate Tencent gallery release.')


def tencent_receipt():
    with tempfile.TemporaryDirectory() as directory:
        key = Path(directory) / 'id_ed25519'
        key.write_text(os.environ['TENCENT_STATIC_SSH_KEY'].strip() + '\n')
        key.chmod(0o600)
        ssh = ['ssh', '-i', str(key), '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes',
               '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=15',
               '-o', 'UserKnownHostsFile=' + str(Path('.github/tencent-known-hosts').resolve()),
               'gallery-publish@111.229.41.153', 'inventory']
        inventory = json.loads(subprocess.check_output(ssh, timeout=180))
    receipt = inventory['receipt']
    require(inventory['verified'] and inventory['tree'] == digest(inventory['entries']) == receipt['tree'] == TENCENT,
            'Tencent live bytes changed')
    extra = receipt['tencentGalleryOverlay']
    require(extra['gallerySource'] == SOURCE and extra['sha256sumListDigest'] == PPT_LIST and
            extra['extraFiles'] == 3452 and extra['extraDirectory'] == 'ppt-download-v1', 'PPT overlay changed')
    # Verify the only difference from the Pages manifest is the Tencent download script.
    entries = inventory['entries']
    index = next(i for i, e in enumerate(entries) if e['path'] == 'index.html')
    html = subprocess.check_output(['git', 'show', 'HEAD:index.html'])
    button = b'<script defer src="ppt-download-v1/button.js"></script>\n'
    require(entries[index] == entry('index.html', html.replace(b'</body>', button + b'</body>')), 'Tencent home')
    entries[index] = entry('index.html', html)
    require(digest(entries) == AFTER, 'unexpected difference between origins')
    return receipt


def confirm_tencent():
    import time
    for _ in range(32):
        receipt = tencent_receipt()
        if receipt['commit'] == os.environ['GITHUB_SHA'] and receipt['run'] == int(os.environ['GITHUB_RUN_ID']):
            require(receipt['tencentGalleryOverlay']['pagesTree'] == AFTER, 'wrong upstream tree')
            print('Both origins verified. Tencent retains its local PPT download script.')
            return
        require(all(receipt.get(k) == v for k, v in PREVIOUS.items()), 'unexpected publication')
        time.sleep(15)
    raise ValueError('Tencent publication has not been confirmed')


if __name__ == '__main__':
    if sys.argv[1:] == ['check-base']:
        check_base()
    elif sys.argv[1:] == ['confirm-tencent']:
        confirm_tencent()
    elif len(sys.argv) == 4 and sys.argv[1] == 'build':
        build(*sys.argv[2:])
    else:
        sys.exit('Use check-base, confirm-tencent or build PROOF NEW_DIRECTORY')
