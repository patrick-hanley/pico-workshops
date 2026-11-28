import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const validator = createRequire(import.meta.url)('gltf-validator')
for (const f of process.argv.slice(2)) {
  const r = await validator.validateBytes(new Uint8Array(readFileSync(f)))
  const i = r.issues
  console.log(f.split('/').pop(), `errors ${i.numErrors} warnings ${i.numWarnings} infos ${i.numInfos}`, i.messages.slice(0, 3).map((m) => m.code + ':' + m.message).join(' | '))
}
