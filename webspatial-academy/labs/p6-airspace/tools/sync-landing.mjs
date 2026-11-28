// Copies this lab's README to the repo's .github/README.md, which GitHub shows as the fork's front page
// (ahead of the workshops README). Image paths are made root-relative; a line links to the main project.
// Run after editing README.md:  node tools/sync-landing.mjs
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const lab = new URL('../', import.meta.url)
const out = new URL('../../../../.github/README.md', import.meta.url)
const md = (await readFile(new URL('README.md', lab), 'utf8')).replaceAll('docs/media/', '/webspatial-academy/labs/p6-airspace/docs/media/')
const banner = '> A lab in [PICO Workshops](https://github.com/RayyanZahid/pico-workshops) (Claude for Spatial Computing, SF, 2026). ' +
  'Code: [`webspatial-academy/labs/p6-airspace`](/webspatial-academy/labs/p6-airspace) · [the workshops README](/README.md)\n\n'
const at = md.indexOf('\n\n') + 2 // after the title
await writeFile(out, `<!-- Generated from webspatial-academy/labs/p6-airspace/README.md by tools/sync-landing.mjs. Edit that file. -->\n${md.slice(0, at)}${banner}${md.slice(at)}`)
console.log(`wrote ${fileURLToPath(out)}`)
