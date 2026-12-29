import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';

const revision = '39021c5372df3d311c9968583c60331e03ab097b';
const files = {
  'en-ru-uk.tzf': '78ab8bfdf294829dcc804ec9403283bb9ce4e69483ea59812c49ea5934b7ee69',
  'silero_vad.onnx': 'f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31',
};
const digest = data => createHash('sha256').update(data).digest('hex');
const dir = new URL('./models/', import.meta.url);
await mkdir(dir, { recursive: true });
for (const [name, expected] of Object.entries(files)) {
  const target = new URL(name, dir);
  const existing = await readFile(target).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (existing && digest(existing) === expected) {
    console.log(`${name}: OK`);
    continue;
  }
  console.log(`Downloading ${name}...`);
  const response = await fetch(`https://raw.githubusercontent.com/dkaraush/tinyasr/${revision}/models/${name}.gz`);
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  const data = gunzipSync(await response.arrayBuffer());
  if (digest(data) !== expected) throw new Error(`${name}: SHA-256 mismatch`);
  await writeFile(target, data);
}
