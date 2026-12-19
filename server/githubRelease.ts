import type { LatestReleaseInfo } from '../src/types/jarvis.ts';

const REPO_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const DEFAULT_RELEASE_REPO = '3q4t54yy/jarvis-desktop';
const CACHE_TTL_MS = 60_000;

let cachedRelease: { repo: string; fetchedAt: number; data: LatestReleaseInfo } | null = null;

interface GitHubAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string;
  html_url?: string;
  published_at?: string;
  body?: string;
  assets?: GitHubAsset[];
}

function normalizeRepo(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  if (!REPO_PATTERN.test(trimmed)) return null;
  return trimmed;
}

function isSafeGitHubDownloadUrl(url: string | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'github.com' ||
        parsed.hostname === 'objects.githubusercontent.com' ||
        parsed.hostname.endsWith('.githubusercontent.com'))
    );
  } catch {
    return false;
  }
}

export async function fetchLatestWindowsRelease(): Promise<LatestReleaseInfo> {
  const repo = normalizeRepo(process.env.GITHUB_RELEASE_REPO || DEFAULT_RELEASE_REPO);

  if (!repo) {
    return {
      available: false,
      repoConfigured: false,
      reason:
        'Переменная GITHUB_RELEASE_REPO (формат owner/repo) задана некорректно — укажите репозиторий в формате owner/repo.',
    };
  }

  const now = Date.now();
  if (cachedRelease && cachedRelease.repo === repo && now - cachedRelease.fetchedAt < CACHE_TTL_MS) {
    return cachedRelease.data;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'jarvis-release-checker',
    };
    if (process.env.GITHUB_TOKEN) {
      headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    }

    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers,
      signal: controller.signal,
    });

    if (res.status === 404) {
      const data: LatestReleaseInfo = {
        available: false,
        repoConfigured: true,
        repo,
        releaseUrl: `https://github.com/${repo}/releases`,
        reason:
          'В указанном репозитории GitHub пока нет опубликованного релиза с файлом JARVIS-Setup-x64.exe. Запустите workflow Build & Release JARVIS Windows Installer.',
      };
      cachedRelease = { repo, fetchedAt: now, data };
      return data;
    }

    if (!res.ok) {
      throw new Error(`GitHub API ответил статусом ${res.status}.`);
    }

    const release = (await res.json()) as GitHubReleaseResponse;
    const assets = Array.isArray(release.assets) ? release.assets : [];

    // Match standalone Windows x64 .exe installer strictly (never a .zip source archive!)
    const exeAsset = assets.find(
      (a) =>
        typeof a.name === 'string' &&
        a.name.toLowerCase() === 'jarvis-setup-x64.exe' &&
        isSafeGitHubDownloadUrl(a.browser_download_url)
    );

    if (!exeAsset || !exeAsset.browser_download_url) {
      const data: LatestReleaseInfo = {
        available: false,
        repoConfigured: true,
        repo,
        version: (release.tag_name || '').replace(/^v/i, '') || undefined,
        releaseUrl: isSafeGitHubDownloadUrl(release.html_url)
          ? release.html_url
          : `https://github.com/${repo}/releases`,
        reason:
          'Последний релиз найден, но отдельный файл JARVIS-Setup-x64.exe к нему ещё не прикреплён.',
      };
      cachedRelease = { repo, fetchedAt: now, data };
      return data;
    }

    // Optional SHA-256 asset text
    let sha256: string | undefined;
    const shaAsset = assets.find(
      (a) =>
        typeof a.name === 'string' &&
        a.name.toLowerCase() === 'jarvis-setup-x64.exe.sha256' &&
        isSafeGitHubDownloadUrl(a.browser_download_url)
    );
    if (shaAsset?.browser_download_url) {
      try {
        const shaRes = await fetch(shaAsset.browser_download_url, {
          signal: controller.signal,
        });
        if (shaRes.ok) {
          const text = (await shaRes.text()).trim();
          const match = text.match(/^[a-fA-F0-9]{64}/);
          if (match) sha256 = match[0].toLowerCase();
        }
      } catch {
        // Checksum fetch is optional
      }
    }

    const data: LatestReleaseInfo = {
      available: true,
      repoConfigured: true,
      repo,
      version: (release.tag_name || '').replace(/^v/i, '') || undefined,
      tagName: release.tag_name,
      releaseName: release.name,
      assetName: exeAsset.name,
      downloadUrl: exeAsset.browser_download_url,
      sizeBytes: typeof exeAsset.size === 'number' ? exeAsset.size : undefined,
      publishedAt: release.published_at,
      releaseUrl: isSafeGitHubDownloadUrl(release.html_url)
        ? release.html_url
        : `https://github.com/${repo}/releases/latest`,
      releaseNotes: release.body,
      sha256,
    };
    cachedRelease = { repo, fetchedAt: now, data };
    return data;
  } catch (err) {
    return {
      available: false,
      repoConfigured: true,
      repo,
      releaseUrl: `https://github.com/${repo}/releases`,
      reason:
        err instanceof Error
          ? `Не удалось проверить GitHub Releases: ${err.message}`
          : 'Не удалось связаться с GitHub Releases.',
    };
  } finally {
    clearTimeout(timer);
  }
}
