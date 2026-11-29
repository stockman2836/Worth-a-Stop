import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { localModelConfig } from '../src/local-model.mjs';

const action = process.argv[2];
if (!['serve', 'pull'].includes(action)) {
  console.log('Usage: node bin/local-ai.mjs serve|pull');
  process.exitCode = action === '--help' ? 0 : 1;
} else {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const config = localModelConfig();
  const portable = resolve(root, '.cache/ai/runtime/ollama.exe');
  const executable = process.platform === 'win32' && existsSync(portable) ? portable : 'ollama';
  const child = spawn(executable, action === 'serve' ? ['serve'] : ['pull', config.model], {
    cwd: root, stdio: 'inherit', windowsHide: true,
    env: { ...process.env, OLLAMA_HOST: new URL(config.url).host, OLLAMA_MODELS: resolve(root, '.cache/ai/models'),
      OLLAMA_NO_CLOUD: '1', OLLAMA_NUM_PARALLEL: '1', OLLAMA_MAX_LOADED_MODELS: '1', OLLAMA_CONTEXT_LENGTH: '8192' },
  });
  child.on('error', error => { console.error('Cannot start Ollama: ' + error.message); process.exitCode = 1; });
  child.on('exit', code => { process.exitCode = code ?? 1; });
  for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => child.kill());
}
