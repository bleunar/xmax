// Lists the images dropped into public/img/schemers/ so the gift page can pick one at random.
// Runs before `npm run dev` and `npm run deploy`; the output (index.json) is gitignored.
import { readdirSync, writeFileSync } from 'node:fs';

const dir = 'public/img/schemers';
const files = readdirSync(dir).filter((f) => /\.(png|gif|webp|jpe?g|svg)$/i.test(f)).sort();
writeFileSync(`${dir}/index.json`, JSON.stringify(files));
console.log(`schemers: ${files.length} image(s)`);
