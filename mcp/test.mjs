import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('stdio → HTTP → FFmpeg → TinyASR', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'tinyasr-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const silence = join(dir, 'тест 1.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'anullsrc', '-t', '1', silence]);
  const client = new Client({ name: 'test', version: '1' });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [join(import.meta.dirname, 'server.mjs')], cwd: dir,
  }));
  assert.equal((await client.listTools()).tools[0].name, 'transcribe_audio');
  const call = args => client.callTool({ name: 'transcribe_audio', arguments: args });
  const result = await call({ file_path: silence, include_segments: true });
  assert.ok(!result.isError, result.content[0].text);
  assert.deepEqual(JSON.parse(result.content[0].text), { text: '', language: 'ru', duration: 1, segments: [] });
  const res = await fetch('http://127.0.0.1:8765/v1/audio/transcriptions?language=de', {
    method: 'POST', headers: { 'Content-Type': 'multipart/form-data; boundary=test' }, body: '--test--\r\n',
  });
  assert.equal(res.status, 400);
  assert.match(await res.text(), /Language/);
  if (process.env.TEST_SPEECH) {
    const speech = await call({ file_path: process.env.TEST_SPEECH, language: 'en', include_segments: true });
    assert.ok(!speech.isError, speech.content[0].text);
    const { text, segments } = JSON.parse(speech.content[0].text);
    assert.ok(text && segments.length && segments[0].end >= segments[0].start);
    console.log(text);
  }
});
