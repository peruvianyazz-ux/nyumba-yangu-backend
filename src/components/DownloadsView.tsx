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
import { api, type ReleasesInfo } from '../lib/api.ts';
import { VISUAL_BANNERS } from '../lib/visualAssets.ts';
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
            windowsExe: {
              tag: `v${APP_VERSION}`,
              name: 'Maze-Setup.exe',
              size: 0,
              url: `${GITHUB_RELEASES_URL}/latest/download/Maze-Setup.exe`,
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
  const winExe = releases?.windowsExe;
  const winZip = releases?.windowsZip;
  const githubAllUrl = releases?.githubReleasesUrl || GITHUB_RELEASES_URL;
  const mirrorPortalUrl = releases?.portalUrl || DEFAULT_DOWNLOAD_URL;

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#D7E6FB] via-[#EAF1FB] to-[#E3ECFA] text-[#0F172A] px-4 py-6 sm:py-10">
      <div className="max-w-3xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/95 border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-white shadow-xs min-h-[40px]"
          >
            <ArrowLeft className="w-4 h-4" />
            {isSignedIn ? 'Back to Workspace' : 'Back to Sign In'}
          </button>

          <a
            href="/Maze_User_Benefits_and_Features_Guide.pdf"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/95 border border-slate-200 text-xs font-semibold text-[#1F5FCF] hover:bg-blue-50 shadow-xs min-h-[40px]"
          >
            <FileText className="w-4 h-4" />
            Features &amp; Benefits PDF
          </a>
        </div>

        <div className="bg-white/95 border border-slate-200/90 rounded-3xl p-6 sm:p-8 text-center shadow-sm shadow-slate-900/5 space-y-5">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-xl bg-blue-50 text-[#1F5FCF] text-xs font-semibold mb-3">
              <img
                src="/icon.png"
                alt="Maze®"
                className="w-4 h-4 rounded object-cover"
                referrerPolicy="no-referrer"
              />
              Official Release Portal · {releases?.latestTag || `v${policies.latest_android_version}`}
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
              Download Maze® &amp; Maze® Business
            </h1>
            <p className="text-sm text-slate-600 mt-2 max-w-xl mx-auto">
              Compact TypeScript builds (~8–12 MB Android APK and Windows desktop app) with household
              inventory, subscriptions, vendor store sync, and community market prices.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-left">
            <div className="relative rounded-2xl overflow-hidden min-h-[124px] flex items-end border border-[#C9DCF8]">
              <img
                src={VISUAL_BANNERS.homePantry}
                alt="Maze Household Pantry & Budget workspace"
                className="absolute inset-0 w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0F172A]/90 via-[#0F172A]/45 to-transparent" />
              <div className="relative z-10 p-4 text-white">
                <p className="text-[11px] font-bold uppercase tracking-wider text-blue-200">
                  Maze® Household
                </p>
                <p className="text-sm font-bold leading-snug">
                  Track groceries, bills &amp; Kenyan market prices
                </p>
              </div>
            </div>

            <div className="relative rounded-2xl overflow-hidden min-h-[124px] flex items-end border border-[#BCE6C6]">
              <img
                src={VISUAL_BANNERS.posCounter}
                alt="Maze Business POS and Inventory workspace"
                className="absolute inset-0 w-full h-full object-cover"
                referrerPolicy="no-referrer"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0B2315]/90 via-[#0B2315]/45 to-transparent" />
              <div className="relative z-10 p-4 text-white">
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-200">
                  Maze® Business
                </p>
                <p className="text-sm font-bold leading-snug">
                  Quick POS till, cashier PINs &amp; stock velocity
                </p>
              </div>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-3 gap-2.5 sm:gap-3" role="tablist">
            {(
              [
                {
                  id: 'android' as const,
                  title: 'Android',
                  sub: 'Compact APK (<15 MB)',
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
                      ? 'border-[#1F5FCF] bg-blue-50/70 text-[#0F172A]'
                      : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                  }`}
                >
                  <span className={active ? 'text-[#1F5FCF]' : 'text-slate-500'}>{tab.icon}</span>
                  <span className="text-xs sm:text-sm font-bold">{tab.title}</span>
                  <span className="text-[11px] text-slate-500">{tab.sub}</span>
                </button>
              );
            })}
          </div>
        </div>

        {platform === 'android' && (
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-slate-900">Android App (.apk)</h2>
              <span className="px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-semibold">
                {loading
                  ? 'Checking latest...'
                  : `Latest: ${androidAsset?.tag || `v${policies.latest_android_version}`}`}
              </span>
            </div>
            <p className="text-sm text-slate-600">
              Lightweight Capacitor Android package supporting both Maze® Household and Maze®
              Business, printable A4 PDFs, inline date selection, and instant cloud sync.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={androidAsset?.url || githubAllUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#1F5FCF] text-white text-sm font-semibold hover:bg-[#194EB0] min-h-[44px]"
              >
                <Download className="w-4 h-4" />
                Download {androidAsset?.name || 'maze.apk'}
              </a>
              <a
                href={githubAllUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[44px]"
              >
                All Versions on GitHub
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
            {androidAsset && (
              <p className="text-xs text-slate-500">
                File: <span className="font-mono">{androidAsset.name}</span>
                {androidAsset.size > 0 ? ` (${formatMegabytes(androidAsset.size)})` : ''}
              </p>
            )}
            <ol className="list-decimal pl-5 space-y-1.5 text-xs text-slate-600 pt-2 border-t border-slate-100">
              <li>
                Tap <strong>Download {androidAsset?.name || 'maze.apk'}</strong> above.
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
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-slate-900">Windows 10 / 11 Desktop</h2>
              <span className="px-2.5 py-1 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-semibold">
                {loading ? 'Checking latest...' : `Latest: ${winExe?.tag || `v${APP_VERSION}`}`}
              </span>
            </div>
            <p className="text-sm text-slate-600">
              Desktop Electron installer (<code>Maze-Setup.exe</code>) for Windows 10 and 11 with
              full Household and Business workspace support.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <a
                href={winExe?.url || githubAllUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-[#1F5FCF] text-white text-sm font-semibold hover:bg-[#194EB0] min-h-[44px]"
              >
                <Download className="w-4 h-4" />
                Download {winExe?.name || 'Maze-Setup.exe'}
              </a>
              {winZip && (
                <a
                  href={winZip.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[44px]"
                >
                  Portable ZIP ({winZip.name})
                </a>
              )}
              <a
                href={githubAllUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[44px]"
              >
                All Versions on GitHub
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
            {winExe && (
              <p className="text-xs text-slate-500">
                File: <span className="font-mono">{winExe.name}</span>
                {winExe.size > 0 ? ` (${formatMegabytes(winExe.size)})` : ''} · Release {winExe.tag}
              </p>
            )}
          </div>
        )}

        {platform === 'web' && (
          <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-slate-900">Web App &amp; iPhone (iOS PWA)</h2>
              <span className="px-2.5 py-1 rounded-xl bg-blue-50 text-[#1F5FCF] text-xs font-semibold">
                Always Up to Date
              </span>
            </div>
            <p className="text-sm text-slate-600">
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
                <span className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-50 text-emerald-700 text-xs font-semibold">
                  <CheckCircle2 className="w-4 h-4" />
                  Maze® App is Installed
                </span>
              ) : null}

              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-2 px-4 py-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 min-h-[44px]"
              >
                {isSignedIn ? 'Open Workspace' : 'Open Maze® Sign In'}
              </button>
            </div>
            <ol className="list-decimal pl-5 space-y-1.5 text-xs text-slate-600 pt-2 border-t border-slate-100">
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
