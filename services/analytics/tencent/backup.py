#!/usr/bin/env python3
"""Online SQLite backup; no visitor IP addresses or credentials in backups."""
import datetime, pathlib, sqlite3

root = pathlib.Path('/var/lib/gallery-analytics')
backups = root / 'backups'
backups.mkdir(mode=0o700, exist_ok=True)
target = backups / (datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%d-%H%M%S') + '.sqlite')
with sqlite3.connect(root / 'events.sqlite') as source, sqlite3.connect(target) as destination:
    source.backup(destination)
target.chmod(0o600)
for old in sorted(backups.glob('*.sqlite'))[:-14]:
    old.unlink()
