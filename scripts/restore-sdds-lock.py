import hashlib
import json
from pathlib import Path
import sys
import zipfile

EXPECTED = "f0843abb7168e4b90ec37cfa7252194a0c526672f3306d9ac503811ddbed0348"
archive, destination = map(Path, sys.argv[1:])
with zipfile.ZipFile(archive) as source:
    candidates = [i for i in source.infolist() if not i.is_dir() and Path(i.filename).name == "package-lock.json"]
    if len(candidates) != 1:
        raise SystemExit("Expected exactly one package-lock.json in diagnostics")
    entry = candidates[0]
    if entry.file_size != 122802:
        raise SystemExit("Unexpected lock-file size")
    data = source.read(entry)
if hashlib.sha256(data).hexdigest() != EXPECTED:
    raise SystemExit("Lock hash mismatch: refusing to replace the reviewed dependency tree")
lock = json.loads(data)
package = json.loads(destination.with_name("package.json").read_text())
if lock.get("lockfileVersion") != 3:
    raise SystemExit("Expected lockfileVersion 3")
root = lock["packages"][""]
for key in ("name", "version", "dependencies", "devDependencies"):
    if root.get(key) != package.get(key):
        raise SystemExit("package.json and lock root differ: " + key)
if destination.exists():
    raise SystemExit("Refusing to overwrite an existing lock file")
destination.write_bytes(data)
print("Restored reviewed lock-file bytes: " + EXPECTED)
