import { browser } from 'wxt/browser';

import { generateKokoroSpeech, releaseKokoro } from '../../services/kokoroTts';
import type { TtsLoadProgress } from '../../types/tts';
import type { TtsModelRequest } from '../../types/ttsModel';

let activeOperation: string | null = null;

browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
  if (!message || typeof message !== 'object' || !('type' in message)) return undefined;
  if (message.type !== 'LEXIWEB_TTS_SETUP_START' || !('operationId' in message) || typeof message.operationId !== 'string') return undefined;
  if (activeOperation) {
    sendResponse({ accepted: false });
    return false;
  }
  activeOperation = message.operationId;
  void runSetup(activeOperation);
  sendResponse({ accepted: true });
  return false;
});

async function notify(message: TtsModelRequest): Promise<void> {
  await browser.runtime.sendMessage(message);
}

async function runSetup(operationId: string): Promise<void> {
  try {
    const assets = new Map<string, { loaded: number; total: number | null }>();
    const progress = (value: TtsLoadProgress) => {
      const file = value.file ?? 'setup';
      const previous = assets.get(file);
      assets.set(file, {
        loaded: value.loaded ?? (typeof value.progress === 'number' && value.total ? value.total * value.progress / 100 : previous?.loaded ?? 0),
        total: value.total ?? previous?.total ?? null,
      });
      const records = [...assets.values()];
      const aggregateLoaded = records.reduce((sum, item) => sum + item.loaded, 0);
      const aggregateTotal = records.every((item) => item.total !== null)
        ? records.reduce((sum, item) => sum + (item.total ?? 0), 0)
        : null;
      void notify({
        type: 'LEXIWEB_TTS_MODEL_PROGRESS',
        operationId,
        progress: { ...value, aggregateLoaded, aggregateTotal },
      });
    };
    await generateKokoroSpeech('LexiWeb narration setup.', 'af_heart', progress);
    await generateKokoroSpeech('LexiWeb narration setup.', 'am_michael', progress);
    await releaseKokoro();
    await notify({ type: 'LEXIWEB_TTS_MODEL_COMPLETE', operationId });
  } catch (error) {
    await releaseKokoro().catch(() => {});
    await notify({
      type: 'LEXIWEB_TTS_MODEL_FAILED',
      operationId,
      error: error instanceof Error ? error.message : 'AI narration setup failed.',
    });
  } finally {
    activeOperation = null;
  }
}
