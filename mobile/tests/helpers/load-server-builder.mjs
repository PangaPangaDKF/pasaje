// Loads the REAL server builder (api/src/offline-builder.mjs of this checkout) for byte-equality tests.
// Its imports (@solana/web3.js, @noble/*) must resolve from an api/node_modules. This lane may not have one (node_modules
// are not committed), so we look in: $PASAJE_API_NODE_MODULES, ../api/node_modules, then the main checkout next to the
// lane (../../pasaje/api/node_modules). The builder file is copied to a temp dir whose node_modules is a symlink to the
// one found, so the code under test is always THIS checkout's builder. Returns null when no node_modules exists.
import { copyFileSync, existsSync, mkdtempSync, symlinkSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const repo = path.resolve(here, '..', '..', '..')
export const SERVER_BUILDER = path.join(repo, 'api', 'src', 'offline-builder.mjs')

export function findApiNodeModules() {
  const candidates = [
    process.env.PASAJE_API_NODE_MODULES,
    path.join(repo, 'api', 'node_modules'),
    path.join(repo, '..', 'pasaje', 'api', 'node_modules'),
  ].filter(Boolean)
  return candidates.find((d) => existsSync(path.join(d, '@solana', 'web3.js', 'package.json'))) ?? null
}

export async function loadServerBuilder() {
  const nm = findApiNodeModules()
  if (!nm || !existsSync(SERVER_BUILDER)) return null
  const dir = mkdtempSync(path.join(os.tmpdir(), 'pasaje-builder-'))
  symlinkSync(nm, path.join(dir, 'node_modules'), 'dir')
  const file = path.join(dir, 'offline-builder.mjs')
  copyFileSync(SERVER_BUILDER, file)
  return import(pathToFileURL(file).href)
}
