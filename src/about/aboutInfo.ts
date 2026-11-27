/** Відомості про програму: розробник, першоджерело, ліцензія, версія. Єдине місце, де вони записані. */

export interface AppInfo {
  version: string;
  electron?: string;
  chrome?: string;
  node?: string;
  platform?: string;
  arch?: string;
  packaged?: boolean;
}

export const ABOUT = {
  appName: 'Ovid Reader',
  developer: 'Stepanaske',
  telegramHandle: '@stepanaske',
  telegramUrl: 'https://t.me/stepanaske',
  originalName: 'OVID',
  originalAuthor: 'GabrielDrapor',
  originalRepo: 'GabrielDrapor/ovid',
  originalUrl: 'https://github.com/GabrielDrapor/ovid',
  licenseName: 'MIT',
  licenseCopyright: 'Copyright (c) 2025 Ovid Contributors',
  /** Репозиторій програми на GitHub (звідти беруться випуски й оновлення). */
  repoUrl: 'https://github.com/StepanSad/Ovid-3D' as string,
} as const;

/** Сторінка нотаток до випуску на GitHub; null, доки адреса репозиторію не задана. */
export function releaseNotesUrl(version: string): string | null {
  if (!ABOUT.repoUrl || !version) return null;
  return `${ABOUT.repoUrl.replace(/\/+$/, '')}/releases/tag/v${version}`;
}

/**
 * Версія й середовище. У програмі їх віддає головний процес Electron (app.getVersion() = версія з package.json);
 * у звичайному браузері (розробка) беремо значення зі збірки або «dev».
 */
export async function loadAppInfo(): Promise<AppInfo> {
  try {
    const fromElectron = await window.electronAPI?.getAppInfo?.();
    if (fromElectron && typeof fromElectron.version === 'string' && fromElectron.version !== '') return fromElectron;
  } catch {
    /* головний процес не відповів: покажемо запасну версію */
  }
  return { version: process.env.REACT_APP_VERSION || 'dev' };
}

export function platformLabel(platform?: string): string {
  if (platform === 'win32') return 'Windows';
  if (platform === 'darwin') return 'macOS';
  if (platform === 'linux') return 'Linux';
  return platform || '';
}

/** «Electron 30.5.1 · Chromium 124… · Windows x64»; порожній рядок, якщо середовище невідоме (браузер). */
export function formatRuntimeLine(info: AppInfo): string {
  const parts: string[] = [];
  if (info.electron) parts.push(`Electron ${info.electron}`);
  if (info.chrome) parts.push(`Chromium ${info.chrome}`);
  const system = [platformLabel(info.platform), info.arch].filter(Boolean).join(' ');
  if (system) parts.push(system);
  return parts.join(' · ');
}

/** Текст для кнопки «Копіювати версію»: його зручно вставити в повідомлення про помилку. */
export function formatVersionReport(info: AppInfo): string {
  const lines = [`${ABOUT.appName} ${info.version}`];
  const runtime = formatRuntimeLine(info);
  if (runtime) lines.push(runtime);
  return lines.join('\n');
}

/**
 * Текст ліцензії абзацами: рядки, зламані на 80 колонках, склеюємо в абзац, щоб він ніс лише слова оригіналу
 * й добре лягав у вузьку картку. Жодного слова не додається й не губиться (це перевіряє тест).
 */
export function licenseParagraphs(text: string): string[] {
  return text
    .replace(/\r\n/g, '\n')
    .trim()
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/\s*\n\s*/g, ' ').trim())
    .filter(Boolean);
}

/** Відкрити https-посилання в системному браузері (в Electron це робить головний процес після перевірки адреси). */
export async function openExternalLink(url: string): Promise<void> {
  const api = window.electronAPI;
  if (api?.openExternal) {
    await api.openExternal(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
