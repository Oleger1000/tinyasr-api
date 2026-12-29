import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { spawn } from 'node:child_process';
import { openAsBlob } from 'node:fs';
import { stat } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';

const root = join(import.meta.dirname, '..');
const binary = join(root, 'target', 'release', process.platform === 'win32' ? 'tinyasr-api.exe' : 'tinyasr-api');
const api = 'http://127.0.0.1:8765';
const server = new McpServer({ name: 'tinyasr', version: '1.0.0' });
let child, starting, idleTimer;
let active = 0;

function stop() {
  clearTimeout(idleTimer);
  child?.kill();
  child = undefined;
}

async function ready() {
  const response = await fetch(`${api}/health`, {
    redirect: 'error', signal: AbortSignal.timeout(1500),
  }).catch(() => null);
  if (!response) return false;
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.engine !== 'tinyasr' || data.status !== 'ok') {
    throw new Error('Порт 8765 занят другим сервисом');
  }
  return true;
}

async function start() {
  if (await ready()) return;
  if (child) throw new Error('Запущенный TinyASR API не отвечает');
  const proc = spawn(binary, [], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'], windowsHide: true });
  child = proc;
  let failure;
  proc.once('error', error => { failure = error; });
  proc.once('close', code => {
    if (child === proc) child = undefined;
    failure ??= new Error(`TinyASR API завершился с кодом ${code}. Проверьте models/ и запуск из терминала.`);
  });
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    await delay(250);
    if (failure) throw failure;
    if (await ready()) return;
  }
  stop();
  throw new Error('TinyASR API не запустился за 120 секунд');
}

process.on('exit', stop);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
process.stdin.on('end', () => process.exit(0));

server.registerTool('transcribe_audio', {
  description: 'Распознаёт речь из локального аудиофайла. Возвращает текст или JSON с временными метками слов.',
  inputSchema: {
    file_path: z.string().refine(isAbsolute, 'Укажите абсолютный путь к аудиофайлу'),
    language: z.enum(['ru', 'en', 'uk']).default('ru'),
    include_segments: z.boolean().default(false),
  },
}, async ({ file_path, language, include_segments }) => {
  active++;
  clearTimeout(idleTimer);
  try {
    const info = await stat(file_path);
    if (!info.isFile() || !info.size || info.size >= 100 * 1024 ** 2) {
      throw new Error('Нужен непустой файл меньше 100 МиБ');
    }
    starting ??= start().finally(() => { starting = undefined; });
    await starting;
    const form = new FormData();
    form.append('file', await openAsBlob(file_path), basename(file_path));
    const response = await fetch(`${api}/v1/audio/transcriptions?language=${language}`, {
      method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(1_800_000),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
    const data = await response.json();
    return { content: [{ type: 'text', text: include_segments ? JSON.stringify(data) : data.text }] };
  } catch (error) {
    return { isError: true, content: [{ type: 'text', text: `Ошибка распознавания: ${error.message}` }] };
  } finally {
    if (--active === 0 && child) idleTimer = setTimeout(stop, 300_000);
  }
});

await server.connect(new StdioServerTransport());
