import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Eye,
  EyeOff,
  HelpCircle,
  Lock,
  Mail,
  ShieldCheck,
  Smartphone,
  Store,
} from 'lucide-react';
import { ApiHttpError, api } from '../lib/api.ts';
import { downloadTextPdf } from '../lib/pdfGenerator.ts';
import { KENYA_COUNTIES, searchKenyaTowns, townsForCounty } from '../shared/kenyaLocations.ts';
import {
  COMPANY_ADDRESS,
  COMPANY_NAME,
  COPYRIGHT_NOTICE,
  defaultPolicies,
  isBuiltinReleasePortalUrl,
  resolveLiveDownloadUrl,
  SUPPORT_EMAIL,
  SUPPORT_PHONE,
} from '../shared/syncCore.ts';
import type { Policies, SessionInfo, VendorProfile } from '../shared/types.ts';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import authBgBusiness from '../assets/images/auth_bg_business_1796047338870.jpg';
import authBgConsumer from '../assets/images/auth_bg_consumer_1796047340102.jpg';

type AuthMode = 'login' | 'signup' | 'verify' | 'set_email' | 'forgot_start' | 'forgot_confirm';

interface AuthScreenProps {
  portal?: 'consumer' | 'vendor';
  onSwitchPortal?: (portal: 'consumer' | 'vendor') => void;
  onAuthenticated: (session: SessionInfo, remember: boolean) => void;
  initialPolicies?: Policies;
  onOpenDownloads?: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  portal = 'consumer',
  onSwitchPortal,
  onAuthenticated,
  initialPolicies,
  onOpenDownloads,
}) => {
  const isBusiness = portal === 'vendor';
  const accentBg = isBusiness ? 'bg-[#2EAB48] hover:bg-[#248F3B]' : 'bg-[#1F5FCF] hover:bg-[#194EB0]';
  const accentText = isBusiness ? 'text-[#2EAB48]' : 'text-[#1F5FCF]';
  const accentRing = isBusiness
    ? 'focus:border-[#2EAB48] focus:ring-[#2EAB48]/20'
    : 'focus:border-[#1F5FCF] focus:ring-[#1F5FCF]/20';
  const accentCheckbox = isBusiness
    ? 'text-[#2EAB48] focus:ring-[#2EAB48]'
    : 'text-[#1F5FCF] focus:ring-[#1F5FCF]';

  const [mode, setMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [resetIdentifier, setResetIdentifier] = useState('');
  const [maskedEmail, setMaskedEmail] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [remember, setRemember] = useState(true);
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [cooldown, setCooldown] = useState(0);
  const [legalTab, setLegalTab] = useState<'setup' | 'privacy' | 'terms' | null>(null);
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  const [accountRole, setAccountRole] = useState<'consumer' | 'vendor'>(
    isBusiness ? 'vendor' : 'consumer'
  );
  const [shopName, setShopName] = useState('');
  const [county, setCounty] = useState('Nairobi');
  const [town, setTown] = useState('Nairobi CBD');
  const [exactLocation, setExactLocation] = useState('');
  const [contactInfo, setContactInfo] = useState('');

  useEffect(() => {
    setAccountRole(isBusiness ? 'vendor' : 'consumer');
  }, [isBusiness]);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldown]);

  const policies = initialPolicies || defaultPolicies();
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const suggestedTowns = townsForCounty(county);
  const filteredTowns = searchKenyaTowns(town, county);

  const clearFeedback = () => {
    setError('');
    setInfo('');
  };

  const applyCooldown = (sec?: number) => {
    setCooldown(typeof sec === 'number' && sec > 0 ? sec : 30);
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!username.trim() || !password) {
      setError('Enter your username and password');
      return;
    }
    setLoading(true);
    try {
      const session = await api.signIn(username.trim(), password, remember);
      onAuthenticated(session, remember);
    } catch (err) {
      if (err instanceof ApiHttpError) {
        if (err.code === 'unverified') {
          setInfo(err.message);
          setMode('verify');
          return;
        }
        if (err.code === 'email_required') {
          setInfo('Add and verify an email address once to secure your account.');
          setMode('set_email');
          return;
        }
        setError(err.message);
      } else {
        setError('Could not sign in. Please try again.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!acceptedTerms) {
      setError('Please accept the Terms of Service and Privacy Policy');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }
    if (password !== password2) {
      setError('Passwords do not match');
      return;
    }
    let vendorProfile: VendorProfile | null = null;
    if (accountRole === 'vendor') {
      if (!county || !town.trim() || !exactLocation.trim()) {
        setError('Vendors must provide County, Town, and Exact Shop/Pick-up Location');
        return;
      }
      vendorProfile = {
        shop_name: shopName.trim() || username.trim(),
        county,
        town: town.trim(),
        exact_location: exactLocation.trim(),
        contact_info: contactInfo.trim() || undefined,
      };
    }

    setLoading(true);
    try {
      const res = await api.signup(
        username.trim(),
        email.trim(),
        password,
        true,
        accountRole,
        vendorProfile
      );
      setMaskedEmail(res.email);
      setCode('');
      setMode('verify');
      applyCooldown(res.cooldown);
      setInfo(`We sent a 6-digit code to ${res.email}.`);
    } catch (err) {
      if (err instanceof ApiHttpError && err.code === 'mail_failed') {
        setInfo(err.message);
        setMode('verify');
      } else {
        setError(err instanceof Error ? err.message : 'Could not create account');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSetEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setLoading(true);
    try {
      const res = await api.setEmail(username.trim(), password, email.trim());
      setMaskedEmail(res.email);
      setCode('');
      setMode('verify');
      applyCooldown(res.cooldown);
      setInfo(`Verification code sent to ${res.email}.`);
    } catch (err) {
      if (err instanceof ApiHttpError && err.code === 'mail_failed') {
        setInfo(err.message);
        setMode('verify');
      } else {
        setError(err instanceof Error ? err.message : 'Could not set email');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setLoading(true);
    try {
      const session = await api.verifyEmail(username.trim(), password, code.trim(), remember);
      onAuthenticated(session, remember);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setLoading(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0) return;
    clearFeedback();
    setLoading(true);
    try {
      const res = await api.resendCode(username.trim(), password);
      setMaskedEmail(res.email);
      applyCooldown(res.cooldown);
      setInfo(`A new 6-digit code was sent to ${res.email}.`);
    } catch (err) {
      if (err instanceof ApiHttpError && err.retryAfter) {
        applyCooldown(err.retryAfter);
      }
      setError(err instanceof Error ? err.message : 'Could not resend code');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotStart = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (mode === 'forgot_confirm' && cooldown > 0) return;
    clearFeedback();
    if (!resetIdentifier.trim()) {
      setError('Enter your username or verified email address');
      return;
    }
    setLoading(true);
    try {
      const res = await api.startPasswordReset(resetIdentifier.trim());
      setMaskedEmail(res.email);
      setUsername(res.username);
      setCode('');
      setPassword('');
      setPassword2('');
      setMode('forgot_confirm');
      applyCooldown(res.cooldown);
      setInfo(`Reset code sent to ${res.email}. It expires in 15 minutes.`);
    } catch (err) {
      if (err instanceof ApiHttpError && err.retryAfter) {
        applyCooldown(err.retryAfter);
      }
      setError(err instanceof Error ? err.message : 'Could not send reset code');
    } finally {
      setLoading(false);
    }
  };

  const handleForgotConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (password.length < 8) {
      setError('New password must be at least 8 characters');
      return;
    }
    if (password !== password2) {
      setError('Passwords do not match');
      return;
    }
    setLoading(true);
    try {
      const res = await api.confirmPasswordReset(resetIdentifier.trim(), code.trim(), password);
      setUsername(res.username);
      setPassword('');
      setPassword2('');
      setCode('');
      setMode('login');
      setInfo('Password updated. Sign in with your new password.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset password');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen flex flex-col justify-between px-4 py-6 sm:px-8 overflow-x-hidden">
      <div className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden">
        <img
          src={isBusiness ? authBgBusiness : authBgConsumer}
          alt=""
          aria-hidden="true"
          className="w-full h-full object-cover scale-[1.02]"
        />
        <div
          className={`absolute inset-0 ${
            isBusiness
              ? 'bg-gradient-to-br from-[#082412]/78 via-[#103B20]/58 to-[#071A0E]/82'
              : 'bg-gradient-to-br from-[#0B1730]/74 via-[#122B5B]/55 to-[#091224]/82'
          }`}
        />
      </div>

      <div className="relative z-10 max-w-5xl w-full mx-auto my-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left column: Domain Overview */}
        <div className="lg:col-span-6 bg-white/92 backdrop-blur-xl border border-white/70 rounded-3xl p-6 sm:p-8 flex flex-col justify-between shadow-2xl shadow-slate-950/20">
          <div>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3.5">
                <img
                  src={isBusiness ? '/business-icon.png' : '/icon.png'}
                  alt={isBusiness ? 'Maze® Business icon' : 'Maze® icon'}
                  className="w-12 h-12 rounded-2xl border border-slate-200/80 object-cover bg-white shadow-sm"
                  referrerPolicy="no-referrer"
                />
                <div>
                  <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                    {isBusiness ? 'Maze® Business' : 'Maze®'}
                  </h1>
                  <p className="text-sm text-slate-500">
                    {isBusiness
                      ? 'Vendor Stock, Sales & Store Prices'
                      : 'Nyumba Yangu · Home Manager'}
                  </p>
                </div>
              </div>
              {onSwitchPortal && (
                <button
                  type="button"
                  onClick={() => onSwitchPortal(isBusiness ? 'consumer' : 'vendor')}
                  className={`px-3.5 py-2 rounded-xl border text-xs font-semibold min-h-[40px] transition-colors ${
                    isBusiness
                      ? 'border-blue-200 bg-blue-50 text-[#1F5FCF] hover:bg-blue-100'
                      : 'border-[#BCE6C6] bg-[#ECF9F0] text-[#2EAB48] hover:bg-[#DDF5E4]'
                  }`}
                >
                  {isBusiness ? 'Household Portal' : 'Maze® Business'}
                </button>
              )}
            </div>

            <h2 className="mt-8 text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight text-balance">
              {isBusiness
                ? 'Live vendor inventory, sales margins, and POS store sync.'
                : 'Thoughtful household planning, spending records, and price insights.'}
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed">
              {isBusiness
                ? 'Manage fast-moving stock, edit SKUs in bulk, log sales with automatic stock updates, connect your POS database, and publish real-time prices across all 47 Kenyan counties.'
                : 'Maze® (Nyumba Yangu) brings household supplies, subscriptions, shopping trips, expense tracking, and community & vendor prices together in one organized workspace.'}
            </p>

            <div className="mt-8 space-y-4 border-t border-slate-100 pt-6">
              <div className="flex items-start gap-3">
                {isBusiness ? (
                  <Store className={`w-5 h-5 ${accentText} shrink-0 mt-0.5`} />
                ) : (
                  <BookOpen className={`w-5 h-5 ${accentText} shrink-0 mt-0.5`} />
                )}
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {isBusiness
                      ? 'Bulk Stock Control & Real-Time Vendor Listings'
                      : 'Household Ledger, Subscriptions & Printable Statements'}
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {isBusiness
                      ? 'Every sale immediately deducts remaining stock and updates buyers on Vendor Prices.'
                      : 'Track custom categories, shopping habits, personal plans, recurring bills, and A4 PDFs.'}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Smartphone className={`w-5 h-5 ${accentText} shrink-0 mt-0.5`} />
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Continuity Across Web, Android &amp; Windows
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Compact apps under 15 MB with compressed background sync across all signed-in devices.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <ShieldCheck className={`w-5 h-5 ${accentText} shrink-0 mt-0.5`} />
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    Private Accounts &amp; Regulatory Care
                  </p>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Protected household and vendor records handled in accordance with the Kenya Data
                    Protection Act, 2019.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-8 pt-4 border-t border-slate-100 flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <button
              type="button"
              onClick={() => setLegalTab('setup')}
              className={`inline-flex items-center gap-1 ${accentText} hover:underline font-medium min-h-[36px]`}
            >
              <HelpCircle className="w-3.5 h-3.5" />
              Setup &amp; App Downloads
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setLegalTab('privacy')}
              className="hover:text-slate-900 hover:underline min-h-[36px]"
            >
              Privacy Policy
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => setLegalTab('terms')}
              className="hover:text-slate-900 hover:underline min-h-[36px]"
            >
              Terms of Service
            </button>
            {onOpenDownloads && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={onOpenDownloads}
                  className={`${accentText} font-semibold hover:underline min-h-[36px]`}
                >
                  Download Apps (.apk / .exe)
                </button>
              </>
            )}
            {!isInstalled && isInstallable && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={install}
                  className={`${accentText} font-semibold hover:underline min-h-[36px]`}
                >
                  Install Web App
                </button>
              </>
            )}
            {!isInstalled && !isInstallable && isIOS && (
              <>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(true)}
                  className={`${accentText} font-semibold hover:underline min-h-[36px]`}
                >
                  Install on iOS
                </button>
              </>
            )}
          </div>
        </div>

        {/* Right column: Auth Form Card */}
        <div className="lg:col-span-6 bg-white/94 backdrop-blur-xl border border-white/70 rounded-3xl p-6 sm:p-8 flex flex-col justify-center shadow-2xl shadow-slate-950/20">
          <div className="mb-6">
            <h2 className="text-xl font-bold text-slate-900">
              {mode === 'login' && `Sign in to ${isBusiness ? 'Maze® Business' : 'your account'}`}
              {mode === 'signup' &&
                (accountRole === 'vendor'
                  ? 'Create a Maze® Business account'
                  : 'Create a household account')}
              {mode === 'verify' && 'Verify your email'}
              {mode === 'set_email' && 'Add your email address'}
              {mode === 'forgot_start' && 'Reset your password'}
              {mode === 'forgot_confirm' && 'Enter reset code & new password'}
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              {mode === 'login' &&
                `Enter your credentials to access your ${isBusiness ? 'vendor' : 'household'} workspace.`}
              {mode === 'signup' && 'We will email a 6-digit verification code to confirm your address.'}
              {mode === 'verify' &&
                `Enter the 6-digit code sent to ${maskedEmail || 'your email'}. Valid for 15 minutes.`}
              {mode === 'set_email' && 'Verify an email address once to protect account recovery.'}
              {mode === 'forgot_start' &&
                'Enter your username or verified email to receive a 6-digit reset code.'}
              {mode === 'forgot_confirm' && `Enter the 6-digit code sent to ${maskedEmail || 'your email'}.`}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-[#D92B2B]"
            >
              {error}
            </div>
          )}

          {info && (
            <div
              className={`mb-4 rounded-xl border px-3.5 py-2.5 text-sm ${
                isBusiness
                  ? 'border-[#BCE6C6] bg-[#ECF9F0] text-[#248F3B]'
                  : 'border-blue-200 bg-blue-50 text-[#1F5FCF]'
              }`}
            >
              {info}
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleSignIn} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">Username</label>
                <input
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className={`w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 ${accentRing}`}
                  placeholder="Your username"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-sm font-medium text-slate-700">Password</label>
                  <button
                    type="button"
                    onClick={() => {
                      clearFeedback();
                      setResetIdentifier(username);
                      setMode('forgot_start');
                    }}
                    className={`text-xs font-medium ${accentText} hover:underline`}
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPass ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 pr-11 text-sm focus:outline-none focus:ring-2 ${accentRing}`}
                    placeholder="Minimum 8 characters"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-500 hover:text-slate-700"
                  >
                    {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className={`h-4 w-4 rounded border-slate-300 ${accentCheckbox}`}
                />
                <span>Keep me signed in on this device</span>
              </label>

              <button
                type="submit"
                disabled={loading}
                className={`w-full min-h-[44px] rounded-xl text-white text-sm font-semibold disabled:opacity-60 transition-colors shadow-sm ${accentBg}`}
              >
                {loading ? 'Signing in...' : 'Sign in'}
              </button>

              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setPassword('');
                    setPassword2('');
                    setMode('signup');
                  }}
                  className={`text-sm font-medium ${accentText} hover:underline min-h-[40px]`}
                >
                  New here? Create an account
                </button>
              </div>
            </form>
          )}

          {mode === 'signup' && (
            <form onSubmit={handleSignup} className="space-y-4">
              {/* Account type selector */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAccountRole('consumer')}
                  className={`min-h-[42px] rounded-xl border text-xs font-semibold transition-colors ${
                    accountRole === 'consumer'
                      ? 'border-[#1F5FCF] bg-blue-50 text-[#1F5FCF]'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Household Member
                </button>
                <button
                  type="button"
                  onClick={() => setAccountRole('vendor')}
                  className={`min-h-[42px] rounded-xl border text-xs font-semibold transition-colors ${
                    accountRole === 'vendor'
                      ? 'border-[#2EAB48] bg-[#ECF9F0] text-[#2EAB48]'
                      : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  Business Vendor
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Username</label>
                  <input
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className={`w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 ${accentRing}`}
                    placeholder="2-30 characters"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">Email</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className={`w-full min-h-[44px] rounded-xl border border-slate-300 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-2 ${accentRing}`}
                      placeholder="you@example.com"
                    />
                  </div>
                </div>
              </div>

              {accountRole === 'vendor' && (
                <div className="rounded-xl border border-[#BCE6C6] bg-[#ECF9F0]/70 p-3.5 space-y-3">
                  <p className="text-xs font-bold text-[#248F3B]">
                    Shop Location (Mandatory for Vendor Prices)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Shop Name (Optional)
                      </label>
                      <input
                        type="text"
                        value={shopName}
                        onChange={(e) => setShopName(e.target.value)}
                        placeholder="Defaults to username"
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Contact Phone / Email (Optional)
                      </label>
                      <input
                        type="text"
                        value={contactInfo}
                        onChange={(e) => setContactInfo(e.target.value)}
                        placeholder="+254 7..."
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        County (47 Kenyan Counties) *
                      </label>
                      <select
                        value={county}
                        onChange={(e) => {
                          const c = e.target.value;
                          setCounty(c);
                          const list = townsForCounty(c);
                          if (list.length > 0) setTown(list[0]);
                        }}
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                      >
                        {KENYA_COUNTIES.map((c) => (
                          <option key={c.code} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Town / Centre *
                      </label>
                      <input
                        list="signup-kenya-towns"
                        value={town}
                        onChange={(e) => setTown(e.target.value)}
                        placeholder="Type or select town"
                        className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                      />
                      <datalist id="signup-kenya-towns">
                        {(filteredTowns.length
                          ? filteredTowns.map((t) => t.town)
                          : suggestedTowns
                        ).map((t) => (
                          <option key={t} value={t} />
                        ))}
                      </datalist>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Exact Street / Building / Estate Location *
                    </label>
                    <input
                      type="text"
                      value={exactLocation}
                      onChange={(e) => setExactLocation(e.target.value)}
                      placeholder="e.g. Kimathi Street, Stall 14, Ground Floor"
                      className="w-full min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 text-xs"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Password (min 8)
                  </label>
                  <input
                    type={showPass ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className={`w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 ${accentRing}`}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Repeat password
                  </label>
                  <input
                    type={showPass ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password2}
                    onChange={(e) => setPassword2(e.target.value)}
                    className={`w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 ${accentRing}`}
                  />
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className={`mt-0.5 h-4 w-4 rounded border-slate-300 ${accentCheckbox}`}
                />
                <span>
                  I agree to the{' '}
                  <button
                    type="button"
                    onClick={() => setLegalTab('terms')}
                    className={`${accentText} underline font-medium`}
                  >
                    Terms of Service
                  </button>{' '}
                  and{' '}
                  <button
                    type="button"
                    onClick={() => setLegalTab('privacy')}
                    className={`${accentText} underline font-medium`}
                  >
                    Privacy Policy
                  </button>
                  .
                </span>
              </label>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Email verification uses a one-time 6-digit code. You can permanently delete your account and cloud data anytime under Settings.
              </p>

              <button
                type="submit"
                disabled={loading}
                className={`w-full min-h-[44px] rounded-xl text-white text-sm font-semibold disabled:opacity-60 transition-colors shadow-sm ${accentBg}`}
              >
                {loading ? 'Sending code...' : 'Create account & send code'}
              </button>

              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('login');
                  }}
                  className="text-sm font-medium text-slate-600 hover:text-slate-900 hover:underline min-h-[40px]"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          )}

          {mode === 'set_email' && (
            <form onSubmit={handleSetEmail} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Email address
                </label>
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={`w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 ${accentRing}`}
                  placeholder="you@example.com"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className={`w-full min-h-[44px] rounded-xl text-white text-sm font-semibold disabled:opacity-60 transition-colors shadow-sm ${accentBg}`}
              >
                {loading ? 'Sending code...' : 'Send 6-digit code'}
              </button>
              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('login');
                  }}
                  className="text-sm font-medium text-slate-600 hover:underline min-h-[40px]"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          )}

          {mode === 'verify' && (
            <form onSubmit={handleVerify} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  6-digit verification code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                  className={`w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-center font-mono text-lg tracking-widest focus:outline-none focus:ring-2 ${accentRing}`}
                  placeholder="000000"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className={`w-full min-h-[44px] rounded-xl text-white text-sm font-semibold disabled:opacity-60 transition-colors shadow-sm ${accentBg}`}
              >
                {loading ? 'Verifying...' : 'Verify & sign in'}
              </button>
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  disabled={loading || cooldown > 0}
                  onClick={handleResend}
                  className={`text-xs font-medium ${accentText} hover:underline min-h-[36px] disabled:text-slate-400 disabled:no-underline`}
                >
                  {cooldown > 0 ? `Resend code (${cooldown}s)` : 'Send a new code'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('login');
                  }}
                  className="text-xs font-medium text-slate-600 hover:underline min-h-[36px]"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          )}

          {mode === 'forgot_start' && (
            <form onSubmit={handleForgotStart} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Username or verified email
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={resetIdentifier}
                    onChange={(e) => setResetIdentifier(e.target.value)}
                    className={`w-full min-h-[44px] rounded-xl border border-slate-300 pl-10 pr-3.5 py-2 text-sm focus:outline-none focus:ring-2 ${accentRing}`}
                    placeholder="Username or you@example.com"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                className={`w-full min-h-[44px] rounded-xl text-white text-sm font-semibold disabled:opacity-60 transition-colors shadow-sm ${accentBg}`}
              >
                {loading ? 'Sending reset code...' : 'Send 6-digit reset code'}
              </button>
              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('login');
                  }}
                  className="text-sm font-medium text-slate-600 hover:underline min-h-[40px]"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          )}

          {mode === 'forgot_confirm' && (
            <form onSubmit={handleForgotConfirm} className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  6-digit reset code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                  className={`w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-center font-mono text-lg tracking-widest focus:outline-none focus:ring-2 ${accentRing}`}
                  placeholder="000000"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  New password (min 8 characters)
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={`w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 ${accentRing}`}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1.5">
                  Confirm new password
                </label>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={password2}
                  onChange={(e) => setPassword2(e.target.value)}
                  className={`w-full min-h-[44px] rounded-xl border border-slate-300 px-3.5 py-2 text-sm focus:outline-none focus:ring-2 ${accentRing}`}
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className={`w-full min-h-[44px] rounded-xl text-white text-sm font-semibold disabled:opacity-60 transition-colors shadow-sm ${accentBg}`}
              >
                {loading ? 'Resetting password...' : 'Reset password'}
              </button>
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  disabled={loading || cooldown > 0}
                  onClick={() => handleForgotStart()}
                  className={`text-xs font-medium ${accentText} hover:underline min-h-[36px] disabled:text-slate-400 disabled:no-underline`}
                >
                  {cooldown > 0 ? `Resend reset code (${cooldown}s)` : 'Resend reset code'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('login');
                  }}
                  className="text-xs font-medium text-slate-600 hover:underline min-h-[36px]"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          )}
        </div>
      </div>

      <footer className="relative z-10 max-w-5xl w-full mx-auto mt-8 pt-4 border-t border-white/20 flex flex-wrap items-center justify-between gap-2 text-xs text-white/85">
        <span>{COPYRIGHT_NOTICE}</span>
        <span>
          {COMPANY_NAME} · {COMPANY_ADDRESS} · Support: {SUPPORT_EMAIL} / {SUPPORT_PHONE}
        </span>
      </footer>

      {legalTab && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl bg-white rounded-3xl border border-slate-200 flex flex-col max-h-[85vh] shadow-2xl">
            <div className="p-5 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 overflow-x-auto">
                {(['setup', 'privacy', 'terms'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setLegalTab(tab)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      legalTab === tab ? `${accentBg} text-white` : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {tab === 'setup' ? 'Setup & Apps' : tab === 'privacy' ? 'Privacy Policy' : 'Terms & EULA'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setLegalTab(null)}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 px-2 py-1"
              >
                Close
              </button>
            </div>
            <div className="p-5 overflow-y-auto text-sm text-slate-700 whitespace-pre-wrap leading-relaxed">
              {legalTab === 'setup' && (
                <>
                  <div className="mb-4 p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Latest Release: <strong>v{policies.latest_android_version}</strong>
                    </span>
                    {onOpenDownloads && isBuiltinReleasePortalUrl(policies.android_download_url) ? (
                      <button
                        type="button"
                        onClick={() => {
                          setLegalTab(null);
                          onOpenDownloads();
                        }}
                        className="text-[#1F5FCF] font-semibold hover:underline"
                      >
                        Open Release Portal
                      </button>
                    ) : (
                      <a
                        href={resolveLiveDownloadUrl(policies.android_download_url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#1F5FCF] font-semibold hover:underline"
                      >
                        Open Release Portal
                      </a>
                    )}
                  </div>
                  {policies.setup_guide}
                </>
              )}
              {legalTab === 'privacy' && (
                <>
                  {policies.privacy_policy}
                  {'\n\n---\n\n'}
                  {policies.ad_policy}
                </>
              )}
              {legalTab === 'terms' && policies.terms_of_service}
            </div>
            <div className="p-4 border-t border-slate-200 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => {
                  if (legalTab === 'setup') {
                    downloadTextPdf(
                      'Maze (Nyumba Yangu) - User & Setup Guide',
                      `Latest Release: v${policies.latest_android_version} | Support: ${SUPPORT_EMAIL}`,
                      [{ heading: 'Setup & Installation Guide', body: policies.setup_guide }],
                      'Maze_User_and_Setup_Guide.pdf'
                    );
                  } else if (legalTab === 'privacy') {
                    downloadTextPdf(
                      'Maze (Nyumba Yangu) - Privacy & Advertising Policy',
                      `${COMPANY_NAME} | ${COMPANY_ADDRESS}`,
                      [
                        { heading: 'Privacy Policy (Kenya DPA 2019)', body: policies.privacy_policy },
                        { heading: 'Advertising Policy', body: policies.ad_policy },
                      ],
                      'Maze_Privacy_Policy.pdf'
                    );
                  } else {
                    downloadTextPdf(
                      'Maze (Nyumba Yangu) - Terms of Service & EULA',
                      `${COMPANY_NAME} | ${COMPANY_ADDRESS}`,
                      [{ heading: 'Terms of Service & EULA', body: policies.terms_of_service }],
                      'Maze_Terms_of_Service.pdf'
                    );
                  }
                }}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Download PDF
              </button>
              <button
                type="button"
                onClick={() => setLegalTab(null)}
                className={`px-4 py-2 rounded-xl text-white text-xs font-semibold ${accentBg}`}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {showIOSGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-sm rounded-3xl bg-white p-6 border border-slate-200 shadow-2xl">
            <h3 className="text-lg font-bold text-slate-900">Install Maze® on iPhone / iPad</h3>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              1. Tap the <strong>Share</strong> icon in Safari.
              <br />
              2. Scroll down and tap <strong>Add to Home Screen</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="mt-4 w-full min-h-[44px] rounded-xl bg-slate-900 text-white text-sm font-semibold"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
