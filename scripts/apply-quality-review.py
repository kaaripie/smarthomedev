import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys
import zipfile

SOURCE = 'fbb5448e7cf11bcb7d21da6e58d5e45b73050aeb'
FRONTEND_HASH = 'f0843abb7168e4b90ec37cfa7252194a0c526672f3306d9ac503811ddbed0348'
LOCK_HASH = '4a3ba5c4299658597519c0a7fe19413835c57983dffb7c0afc12ee73390c1cd8'
PATCH_HASH = 'ec30cdf5468acbe922705f059aba5b7081b922224a2dcbcb3008f62f53218bd4'
PATHS = ['frontend/index.html', 'frontend/src/api.test.mjs', 'frontend/src/api/demo.mjs', 'frontend/src/domain.mjs', 'frontend/src/domain.test.mjs', 'frontend/src/main.jsx', 'frontend/src/styles.css', 'frontend/src/useRegistry.mjs', 'tooling/eslint.config.mjs', 'tooling/package.json']

def git(*args):
    subprocess.run(['git', *args], check=True)

def require(condition, message):
    if not condition:
        raise SystemExit(message)

def replace_once(text, old, new):
    require(text.count(old) == 1, 'Unexpected source; refusing replacement: ' + old)
    return text.replace(old, new)

def fix_lint():
    replacements = {'frontend/src/useRegistry.mjs': [("import { useEffect, useRef, useState }", "import { useCallback, useEffect, useRef, useState }"), ('  function invalidate() {\n    generation.current++;\n    setPreview(null);\n  }', '  const invalidate = useCallback(() => {\n    generation.current++;\n    setPreview(null);\n  }, []);'), ('  async function run(operation) {', '  const run = useCallback(async (operation) => {'), ('  }\n  async function reload() {', '  }, [invalidate]);\n  const reload = useCallback(async () => {'), ('    if (active.current) setRegistry(next);\n  }', '    if (active.current) setRegistry(next);\n  }, []);'), ('      active.current = false;\n      generation.current++;', '      active.current = false;'), ('  }, []);\n  return {', '  }, [reload, run]);\n  return {')], 'frontend/src/api.test.mjs': [("import { createDemoApi } from './api/demo.mjs';", "import { createDemoApi } from './api/demo.mjs';\nimport { seed } from './domain.mjs';"), ('    api = createDemoApi(store),\n    state = await api.getRegistry();', "    api = createDemoApi(store);\n  const legacyRows = structuredClone(seed);\n  legacyRows[0].number = '101-legacy';"), ('      rows: state.rows.map(\n        ({ templateLabel, kitKey, kitLabel, deliveryLabel, workerLabel, ...a }) => a,\n      ),', '      rows: legacyRows,'), ('  assert.equal((await api.getRegistry()).revision, 0);', "  assert.equal((await api.getRegistry()).revision, 0);\n  assert.equal((await api.getRegistry()).rows[0].number, '101-legacy');")]}
    for name, changes in replacements.items():
        path = Path(name)
        content = path.read_text()
        for old, new in changes:
            content = replace_once(content, old, new)
        path.write_text(content)

def import_review(archive):
    require(not Path('tooling/package-lock.json').exists(), 'Tooling lock already exists; importer is one-time')
    git('merge-base', '--is-ancestor', SOURCE, 'HEAD')
    git('diff', '--exit-code', SOURCE, 'HEAD', '--', *PATHS)
    require(hashlib.sha256(Path('frontend/package-lock.json').read_bytes()).hexdigest() == FRONTEND_HASH, 'Frontend lock changed')
    with zipfile.ZipFile(archive) as z:
        def read_unique(basename):
            entries = [item for item in z.infolist() if item.filename.rsplit('/', 1)[-1] == basename]
            require(len(entries) == 1, 'Missing or duplicate artifact: ' + basename)
            require(entries[0].file_size < 2000000, 'Oversized artifact')
            return z.read(entries[0])
        require(read_unique('source-revision.txt').decode().strip() == SOURCE, 'Wrong source revision')
        patch = read_unique('formatting.patch')
        lock = read_unique('tooling-package-lock.json')
    require(hashlib.sha256(patch).hexdigest() == PATCH_HASH, 'Patch hash mismatch')
    require(hashlib.sha256(lock).hexdigest() == LOCK_HASH, 'Tooling lock hash mismatch')
    manifest = json.loads(Path('tooling/package.json').read_text())
    root = json.loads(lock)['packages']['']
    require(root['name'] == manifest['name'] and root['devDependencies'] == manifest['devDependencies'] and root['engines'] == manifest['engines'], 'Tooling manifest mismatch')
    paths = re.findall(r'^diff --git a/(.+) b/(.+)$', patch.decode(), re.M)
    require(paths == [(p, p) for p in PATHS], 'Unexpected patch scope')
    subprocess.run(['git', 'apply', '--check', '-'], input=patch, check=True)
    subprocess.run(['git', 'apply', '-'], input=patch, check=True)
    Path('tooling/package-lock.json').write_bytes(lock)
    git('add', '--', *PATHS, 'tooling/package-lock.json')
    git('commit', '-m', 'style: apply reviewed Prettier baseline and tooling lock')

if sys.argv[1] == '--fix-lint':
    fix_lint()
else:
    import_review(sys.argv[1])
