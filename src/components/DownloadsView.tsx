import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Laptop,
  MessageCircle,
  Smartphone,
} from 'lucide-react';
import { api, resolveApiUrl, type ReleasesInfo } from '../lib/api.ts';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import {
  APP_VERSION,
  COMPANY_NAME,
  COPYRIGHT_NOTICE,
  DEFAULT_DOWNLOAD_URL,
  GITHUB_RELEASES_URL,
  SUPPORT_EMAIL,
  SUPPORT_PHONE,
  SUPPORT_WA_URL,
} from '../shared/syncCore.ts';
import type { Policies } from '../shared/types.ts';

type PlatformTab = 'android' | 'windows' | 'web';

interface DownloadsViewProps {
  policies: Policies;
  isSignedIn: boolean;
  onBack: () => void;
}

function detectInitialPlatform(): PlatformTab {
  if (typeof navigator === 'undefined') return 'android';
  const ua = navigator.userAgent || '';
  if (/android/i.test(ua)) return 'android';
  if (/windows/i.test(ua)) return 'windows';
  if (/iphone|ipad|ipod|macintosh/i.test(ua)) return 'web';
  return 'android';
}

function formatMegabytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const DownloadsView: React.FC<DownloadsViewProps> = ({
  policies,
  isSignedIn,
  onBack,
}) => {
  const [platform, setPlatform] = useState<PlatformTab>(detectInitialPlatform);
  const [releases, setReleases] = useState<ReleasesInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  useEffect(() => {
    let cancelled = false;
    api
      .getReleases()
      .then((res) => {
        if (!cancelled) setReleases(res);
      })
      .catch(() => {
        if (!cancelled) {
          setReleases({
            latestTag: `v${policies.latest_android_version || APP_VERSION}`,
            portalUrl: DEFAULT_DOWNLOAD_URL,
            githubReleasesUrl: GITHUB_RELEASES_URL,
            android: {
              tag: `v${APP_VERSION}`,
              name: 'maze.apk',
              size: 11_200_000,
              url: `${GITHUB_RELEASES_URL}/latest/download/maze.apk`,
              published_at: '',
            },
            businessAndroid: {
              tag: `v${APP_VERSION}`,
              name: 'maze-business.apk',
              size: 11_200_000,
              url: `${GITHUB_RELEASES_URL}/latest/download/maze-business.apk`,
              published_at: '',
            },
            windowsExe: {
              tag: `v${APP_VERSION}`,
              name: 'Maze-Setup.exe',
              size: 0,
              url: `${GITHUB_RELEASES_URL}/latest/download/Maze-Setup.exe`,
              published_at: '',
            },
            businessWindowsExe: {
              tag: `v${APP_VERSION}`,
              name: 'Maze-Business-Setup.exe',
              size: 0,
              url: `${GITHUB_RELEASES_URL}/latest/download/Maze-Business-Setup.exe`,
              published_at: '',
            },
            windowsZip: null,
          });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [policies.latest_android_version]);

  const androidAsset = releases?.android;
  const businessAndroidAsset = releases?.businessAndroid;
  const winExe = releases?.windowsExe;
  const businessWinExe = releases?.businessWindowsExe;
  const winZip = releases?.windowsZip;
  const githubAllUrl = releases?.githubReleasesUrl || GITHUB_RELEASES_URL;
  const mirrorPortalUrl = releases?.portalUrl || DEFAULT_DOWNLOAD_URL;
  const consumerApkUrl =
    policies.download_urls?.android_consumer || androidAsset?.url || githubAllUrl;
  const businessApkUrl =
    policies.download_urls?.android_business ||
    businessAndroidAsset?.url ||
    `${githubAllUrl}/latest/download/maze-business.apk`;
  const consumerExeUrl =
    policies.download_urls?.windows_consumer || winExe?.url || githubAllUrl;
  const businessExeUrl =
    policies.download_urls?.windows_business ||
    businessWinExe?.url ||
    `${githubAllUrl}/latest/download/Maze-Business-Setup.exe`;

  return (
    <div className="min-h-screen warm-bento-canvas text-[#0F172A] dark:text-white px-4 py-6 sm:py-10">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-white/80 dark:bg-[#0A0A0A] backdrop-blur-md border border-white/90 dark:border-[#2C2C2E] text-xs font-semibold text-slate-700 dark:text-white hover:bg-white dark:hover:bg-[#141414] shadow-xs min-h-[40px]"
          >
            <ArrowLeft className="w-4 h-4" />
            {isSignedIn ? 'Back to Workspace' : 'Back to Sign In'}
          </button>

          <a
            href={resolveApiUrl('/Maze_User_Benefits_and_Features_Guide.pdf')}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-white/80 dark:bg-[#0A0A0A] backdrop-blur-md border border-white/90 dark:border-[#2C2C2E] text-xs font-semibold text-[#1F5FCF] dark:text-[#93C5FD] hover:bg-white dark:hover:bg-[#141414] shadow-xs min-h-[40px]"
          >
            <FileText className="w-4 h-4" />
            Features &amp; Benefits PDF
          </a>
        </div>

        <div className="bento-glass p-6 sm:p-8 text-center space-y-5">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-xl bg-blue-50 dark:bg-[#141414] text-[#1F5FCF] dark:text-[#93C5FD] text-xs font-semibold mb-3">
              <img
                src="/icon.png"
                alt="Maze®"
                className="w-4 h-4 rounded object-cover"
                referrerPolicy="no-referrer"
              />
              Official Release Portal · {releases?.latestTag || `v${policies.latest_android_version}`}
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
              Download Maze® &amp; Maze® Business
            </h1>
            <p className="text-sm text-slate-600 dark:text-[#B4B4BA] mt-2 max-w-xl mx-auto">
              Separate installable Android APKs (&lt;15 MB) and Windows desktop apps for{' '}
              <strong>Maze® (Household)</strong> and <strong>Maze® Business</strong> sharing one
              unified cloud ledger.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
            <div className="rounded-[8px] border border-[#C9DCF8] dark:border-[#2C2C2E] bg-white dark:bg-[#141414] p-3.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#1F5FCF] dark:text-[#93C5FD]">Maze® Household</p>
              <p className="mt-1 text-sm font-semibold leading-snug text-[#111827] dark:text-white">Track groceries, bills &amp; Kenyan market prices</p>
            </div>
            <div className="rounded-[8px] border border-[#BCE6C6] dark:border-[#2C2C2E] bg-white dark:bg-[#141414] p-3.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#0F5132] dark:text-[#86EFAC]">Maze® Business</p>
              <p className="mt-1 text-sm font-semibold leading-snug text-[#111827] dark:text-white">Quick POS till, cashier PINs &amp; stock velocity</p>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-3 gap-2.5 sm:gap-3" role="tablist">
            {(
              [
                {
                  id: 'android' as const,
                  title: 'Android',
                  sub: 'Compact APKs (<15 MB)',
                  icon: <Smartphone className="w-5 h-5" />,
                },
                {
                  id: 'windows' as const,
                  title: 'Windows',
                  sub: 'Desktop (.exe)',
                  icon: <Laptop className="w-5 h-5" />,
                },
                {
                  id: 'web' as const,
                  title: 'Web & iPhone',
                  sub: 'PWA / Safari',
                  icon: <Globe className="w-5 h-5" />,
                },
              ] as const
            ).map((tab) => {
              const active = platform === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPlatform(tab.id)}
                  className={`rounded-xl border-2 p-3 sm:p-4 text-center transition-colors flex flex-col items-center gap-1 ${
                    active
                      ? 'border-[#1F5FCF] bg-blue-50/70 dark:border-white dark:bg-[#141414] text-[#0F172A] dark:text-white'
                      : 'border-slate-200 dark:border-[#2C2C2E] bg-white dark:bg-[#0A0A0A] text-slate-600 dark:text-[#B4B4BA] hover:border-slate-300 dark:hover:border-[#3F3F46]'
                  }`}
                >
                  <span className={active ? 'text-[#1F5FCF] dark:text-white' : 'text-slate-500 dark:text-[#B4B4BA]'}>{tab.icon}</span>
                  <span className="text-xs sm:text-sm font-bold">{tab.title}</span>
                  <span className="text-[11px] text-slate-500 dark:text-[#B4B4BA]">{tab.sub}</span>
                </button>
              );
            })}
          </div>
        </div>

        {platform === 'android' && (
          <div className="bg-white dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#2C2C2E] rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">Android Apps (.apk)</h2>
              <span className="px-2.5 py-1 rounded-xl bg-emerald-50 dark:bg-[#052E16] text-emerald-700 dark:text-[#86EFAC] text-xs font-semibold">
                {loading
                  ? 'Checking latest...'
                  : `Latest: ${androidAsset?.tag || `v${policies.latest_android_version}`}`}
              </span>
            </div>
            <p className="text-sm text-slate-600 dark:text-[#B4B4BA]">
              Install <strong>Maze®</strong> for household tracking &amp; shopping, or{' '}
              <strong>Maze® Business</strong> with its own dedicated green app icon — side-by-side
              on the same phone and powered by the same live backend.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-blue-200 dark:border-[#2C2C2E] bg-blue-50/50 dark:bg-[#141414] p-4 space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/icon.png"
                    alt="Maze Household"
                    className="w-8 h-8 rounded-lg object-cover border border-blue-200 bg-white"
                    referrerPolicy="no-referrer"
                  />
                  <div>
                    <p className="text-sm font-bold text-slate-900">Maze® (Household)</p>
                    <p className="text-[11px] text-slate-600 font-mono">
                      {androidAsset?.name || 'maze.apk'}
                      {androidAsset?.size ? ` · ${formatMegabytes(androidAsset.size)}` : ''}
                    </p>
                  </div>
                </div>
                <a
                  href={consumerApkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#1F5FCF] text-white text-xs sm:text-sm font-semibold hover:bg-[#194EB0] min-h-[44px]"
                >
                  <Download className="w-4 h-4" />
                  Download {androidAsset?.name || 'maze.apk'}
                </a>
              </div>

              <div className="rounded-xl border border-emerald-200 dark:border-[#2C2C2E] bg-emerald-50/50 dark:bg-[#141414] p-4 space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/business-icon.png"
                    alt="Maze Business"
                    className="w-8 h-8 rounded-lg object-cover border border-emerald-200 dark:border-[#2C2C2E] bg-white dark:bg-black"
                    referrerPolicy="no-referrer"
                  />
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">Maze® Business</p>
                    <p className="text-[11px] text-slate-600 dark:text-[#B4B4BA] font-mono">
                      {businessAndroidAsset?.name || 'maze-business.apk'}
                      {businessAndroidAsset?.size
                        ? ` · ${formatMegabytes(businessAndroidAsset.size)}`
                        : ''}
                    </p>
                  </div>
                </div>
                <a
                  href={businessApkUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2EAB48] text-white text-xs sm:text-sm font-semibold hover:bg-[#248F3B] min-h-[44px]"
                >
                  <Download className="w-4 h-4" />
                  Download {businessAndroidAsset?.name || 'maze-business.apk'}
                </a>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={githubAllUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-[#2C2C2E] text-xs font-semibold text-slate-700 dark:text-white hover:bg-slate-50 dark:hover:bg-[#141414] min-h-[40px]"
              >
                All Versions on GitHub
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
            <ol className="list-decimal pl-5 space-y-1.5 text-xs text-slate-600 dark:text-[#B4B4BA] pt-2 border-t border-slate-100 dark:border-[#2C2C2E]">
              <li>
                Tap <strong>Download</strong> on the Maze® Household or Maze® Business APK card
                above.
              </li>
              <li>
                Open the downloaded <code>.apk</code> from your notifications or{' '}
                <strong>Files / Downloads</strong> folder.
              </li>
              <li>
                Allow <strong>Install unknown apps</strong> for your browser if prompted, then tap{' '}
                <strong>Install</strong> (or <strong>Update</strong>).
              </li>
            </ol>
          </div>
        )}

        {platform === 'windows' && (
          <div className="bg-white dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#2C2C2E] rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">Windows 10 / 11 Desktop</h2>
              <span className="px-2.5 py-1 rounded-xl bg-emerald-50 dark:bg-[#052E16] text-emerald-700 dark:text-[#86EFAC] text-xs font-semibold">
                {loading ? 'Checking latest...' : `Latest: ${winExe?.tag || `v${APP_VERSION}`}`}
              </span>
            </div>
            <p className="text-sm text-slate-600 dark:text-[#B4B4BA]">
              Dedicated Windows installers for <strong>Maze® Household</strong> (
              <code>Maze-Setup.exe</code>) and <strong>Maze® Business</strong> (
              <code>Maze-Business-Setup.exe</code>) with full offline sync.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-blue-200 dark:border-[#2C2C2E] bg-blue-50/50 dark:bg-[#141414] p-4 space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/icon.png"
                    alt="Maze Household"
                    className="w-8 h-8 rounded-lg object-cover border border-blue-200 dark:border-[#2C2C2E] bg-white dark:bg-black"
                    referrerPolicy="no-referrer"
                  />
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">Maze® (Household)</p>
                    <p className="text-[11px] text-slate-600 dark:text-[#B4B4BA] font-mono">
                      {winExe?.name || 'Maze-Setup.exe'}
                      {winExe?.size ? ` · ${formatMegabytes(winExe.size)}` : ''}
                    </p>
                  </div>
                </div>
                <a
                  href={consumerExeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#1F5FCF] text-white text-xs sm:text-sm font-semibold hover:bg-[#194EB0] min-h-[44px]"
                >
                  <Download className="w-4 h-4" />
                  Download {winExe?.name || 'Maze-Setup.exe'}
                </a>
              </div>

              <div className="rounded-xl border border-emerald-200 dark:border-[#2C2C2E] bg-emerald-50/50 dark:bg-[#141414] p-4 space-y-2.5">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/business-icon.png"
                    alt="Maze Business"
                    className="w-8 h-8 rounded-lg object-cover border border-emerald-200 dark:border-[#2C2C2E] bg-white dark:bg-black"
                    referrerPolicy="no-referrer"
                  />
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">Maze® Business</p>
                    <p className="text-[11px] text-slate-600 dark:text-[#B4B4BA] font-mono">
                      {businessWinExe?.name || 'Maze-Business-Setup.exe'}
                      {businessWinExe?.size ? ` · ${formatMegabytes(businessWinExe.size)}` : ''}
                    </p>
                  </div>
                </div>
                <a
                  href={businessExeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#2EAB48] text-white text-xs sm:text-sm font-semibold hover:bg-[#248F3B] min-h-[44px]"
                >
                  <Download className="w-4 h-4" />
                  Download {businessWinExe?.name || 'Maze-Business-Setup.exe'}
                </a>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              {winZip && (
                <a
                  href={winZip.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-[#2C2C2E] text-xs font-semibold text-slate-700 dark:text-white hover:bg-slate-50 dark:hover:bg-[#141414] min-h-[40px]"
                >
                  Portable ZIP ({winZip.name})
                </a>
              )}
              <a
                href={githubAllUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-slate-200 dark:border-[#2C2C2E] text-xs font-semibold text-slate-700 dark:text-white hover:bg-slate-50 dark:hover:bg-[#141414] min-h-[40px]"
              >
                All Versions on GitHub
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        )}

        {platform === 'web' && (
          <div className="bg-white dark:bg-[#0A0A0A] border border-slate-200 dark:border-[#2C2C2E] rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">Web App &amp; iPhone (iOS PWA)</h2>
              <span className="px-2.5 py-1 rounded-xl bg-blue-50 dark:bg-[#141414] text-[#1F5FCF] dark:text-[#93C5FD] text-xs font-semibold">
                Always Up to Date
              </span>
            </div>
            <p className="text-sm text-slate-600 dark:text-[#B4B4BA]">
              Use Maze® or Maze® Business immediately in your browser, or install onto your Home
              Screen for offline-first full-screen access.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              {!isInstalled && isInstallable ? (
                <button
                  type="button"
                  onClick={install}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#1F5FCF] text-white text-sm font-semibold hover:bg-[#194EB0] min-h-[44px]"
                >
                  <Download className="w-4 h-4" />
                  Install Web App
                </button>
              ) : isInstalled ? (
                <span className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-50 dark:bg-[#052E16] text-emerald-700 dark:text-[#86EFAC] text-xs font-semibold">
                  <CheckCircle2 className="w-4 h-4" />
                  Maze® App is Installed
                </span>
              ) : null}

              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-slate-200 dark:border-[#2C2C2E] text-xs font-semibold text-slate-700 dark:text-white hover:bg-slate-50 dark:hover:bg-[#141414] min-h-[44px]"
              >
                {isSignedIn ? 'Open Workspace' : 'Open Maze® Sign In'}
              </button>
            </div>
            <ol className="list-decimal pl-5 space-y-1.5 text-xs text-slate-600 dark:text-[#B4B4BA] pt-2 border-t border-slate-100 dark:border-[#2C2C2E]">
              {isIOS ? (
                <>
                  <li>
                    Open this site in <strong>Safari</strong> on your iPhone or iPad.
                  </li>
                  <li>
                    Tap <strong>Share → Add to Home Screen</strong>.
                  </li>
                </>
              ) : (
                <>
                  <li>
                    In Chrome or Edge, click <strong>Install App</strong> above or in the address bar.
                  </li>
                  <li>On iPhone/iPad Safari, tap Share → Add to Home Screen.</li>
                </>
              )}
            </ol>
          </div>
        )}

        <div className="text-center text-xs text-slate-500 space-y-2 pb-4">
          <div className="flex flex-wrap items-center justify-center gap-3">
            <a
              href={mirrorPortalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1F5FCF] font-medium hover:underline inline-flex items-center gap-1"
            >
              Standalone Release Mirror <ExternalLink className="w-3 h-3" />
            </a>
            <span aria-hidden="true">·</span>
            <a
              href={githubAllUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1F5FCF] font-medium hover:underline inline-flex items-center gap-1"
            >
              GitHub Releases <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          <p className="flex flex-wrap items-center justify-center gap-2">
            <span>{COMPANY_NAME}</span>
            <span aria-hidden="true">·</span>
            <a href={`mailto:${SUPPORT_EMAIL}`} className="text-[#1F5FCF] hover:underline">
              {SUPPORT_EMAIL}
            </a>
            <span aria-hidden="true">·</span>
            <a
              href={SUPPORT_WA_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[#1F5FCF] hover:underline"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              {SUPPORT_PHONE}
            </a>
          </p>
          <p>{COPYRIGHT_NOTICE}</p>
        </div>
      </div>
    </div>
  );
};
