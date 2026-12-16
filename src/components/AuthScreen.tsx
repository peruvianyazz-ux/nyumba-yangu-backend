import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Eye,
  EyeOff,
  HelpCircle,
  LocateFixed,
  Lock,
  Mail,
  ShieldCheck,
  Smartphone,
  Store,
  User,
} from 'lucide-react';
import { ApiHttpError, api } from '../lib/api.ts';
import {
  IS_BUSINESS_FLAVOR,
  IS_CONSUMER_FLAVOR,
  IS_UNIFIED_FLAVOR,
} from '../lib/appFlavor.ts';
import {
  preloadFirebase,
  signInWithGooglePopup,
  syncFirebaseUserDoc,
  type FirebaseSignInResult,
} from '../lib/firebase.ts';
import {
  createClientVaultBundle,
  unwrapDekWithPassword,
  unwrapDekWithRecovery,
  wrapDekWithPassword,
} from '../lib/crypto.ts';
import { downloadTextPdf } from '../lib/pdfGenerator.ts';
import {
  KENYA_COUNTIES,
  detectBrowserKenyanLocation,
  townsForCounty,
} from '../shared/kenyaLocations.ts';
import {
  COMPANY_ADDRESS,
  COMPANY_NAME,
  COPYRIGHT_NOTICE,
  isBuiltinReleasePortalUrl,
  resolveLiveDownloadUrl,
  defaultPolicies,
  SUPPORT_EMAIL,
  SUPPORT_PHONE,
} from '../shared/syncCore.ts';
import { buildFullUserManualText } from '../shared/appDocumentation.ts';
import type { Policies, SessionInfo, VendorProfile } from '../shared/types.ts';
import type { BusinessVerticalId } from '../shared/businessVerticals.ts';
import { validateUsernamePolicy } from '../shared/usernamePolicy.ts';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { BusinessTypeSelectorGrid } from './BusinessTypeSelectorGrid.tsx';
import { LocationSearchSelect } from './LocationSearchSelect.tsx';
import { RecoveryKeyModal } from './RecoveryKeyModal.tsx';
import { StoreIconPicker } from './StoreIconPicker.tsx';
import authBgBusiness from '../assets/images/auth_bg_business.webp';
import authBgConsumer from '../assets/images/auth_bg_consumer.webp';

type AuthMode =
  | 'login'
  | 'signup'
  | 'verify'
  | 'set_email'
  | 'forgot_start'
  | 'forgot_confirm'
  | 'firebase_vendor_setup';

interface AuthScreenProps {
  portal?: 'consumer' | 'vendor';
  onSwitchPortal?: (portal: 'consumer' | 'vendor') => void;
  onAuthenticated: (session: SessionInfo, remember: boolean, vaultDek?: Uint8Array | null) => void;
  initialPolicies?: Policies;
  onOpenDownloads?: () => void;
  onOpenMall?: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  portal = 'consumer',
  onSwitchPortal,
  onAuthenticated,
  initialPolicies,
  onOpenDownloads,
  onOpenMall,
}) => {
  const isBusiness = portal === 'vendor';
  const accentBg = isBusiness ? 'bg-[#2EAB48] hover:bg-[#248F3B]' : 'bg-[#536779] hover:bg-[#45596B]';
  const accentText = isBusiness ? 'text-lime-300' : 'text-slate-200';
  const accentRing = isBusiness
    ? 'focus:border-lime-300/70 focus:ring-lime-300/30'
    : 'focus:border-slate-300/80 focus:ring-slate-300/30';
  const accentCheckbox = isBusiness
    ? 'text-emerald-500 focus:ring-lime-300'
    : 'text-slate-600 focus:ring-slate-400';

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
    IS_BUSINESS_FLAVOR ? 'vendor' : IS_CONSUMER_FLAVOR ? 'consumer' : isBusiness ? 'vendor' : 'consumer'
  );
  const [businessType, setBusinessType] = useState<BusinessVerticalId | ''>('');
  const [shopName, setShopName] = useState('');
  const [county, setCounty] = useState('Nairobi');
  const [town, setTown] = useState('Nairobi CBD');
  const [exactLocation, setExactLocation] = useState('');
  const [contactInfo, setContactInfo] = useState('');
  const [vendorIcon, setVendorIcon] = useState<string | undefined>('icon:mart-bag');
  const [gpsLoading, setGpsLoading] = useState(false);
  const [gpsNotice, setGpsNotice] = useState('');

  // Optional Zero-Knowledge E2EE & recovery state (disabled by default; opt-in)
  const [enableE2EE, setEnableE2EE] = useState(false);
  const [pendingVaultDek, setPendingVaultDek] = useState<Uint8Array | null>(null);
  const [pendingRecoveryKey, setPendingRecoveryKey] = useState('');
  const [showRecoveryModal, setShowRecoveryModal] = useState(false);
  const [pendingAuthAfterRecovery, setPendingAuthAfterRecovery] = useState<{
    session: SessionInfo;
    remember: boolean;
    dek: Uint8Array;
  } | null>(null);
  const [recoveryKeyInput, setRecoveryKeyInput] = useState('');
  const [resetEnvelope, setResetEnvelope] = useState<{
    resetToken: string;
    vaultSalt: string | null;
    wrappedDekRecovery: string | null;
  } | null>(null);

  // Firebase Google Sign-In pending vendor profile completion state
  const [pendingFirebaseAuth, setPendingFirebaseAuth] = useState<FirebaseSignInResult | null>(null);

  useEffect(() => {
    void preloadFirebase();
  }, []);

  useEffect(() => {
    setAccountRole(
      IS_BUSINESS_FLAVOR ? 'vendor' : IS_CONSUMER_FLAVOR ? 'consumer' : isBusiness ? 'vendor' : 'consumer'
    );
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

  const clearFeedback = () => {
    setError('');
    setInfo('');
  };

  const applyCooldown = (sec?: number) => {
    setCooldown(typeof sec === 'number' && sec > 0 ? sec : 30);
  };

  const handleDetectVendorGps = async () => {
    setGpsNotice('');
    setGpsLoading(true);
    try {
      const detected = await detectBrowserKenyanLocation();
      setCounty(detected.county);
      setTown(detected.town || townsForCounty(detected.county)[0] || '');
      setGpsNotice(`Detected ${detected.town}, ${detected.county}`);
    } catch (err) {
      setGpsNotice(
        err instanceof Error
          ? err.message
          : 'Could not detect location. Please pick County & Town manually.'
      );
    } finally {
      setGpsLoading(false);
    }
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
      if (session.vault_envelope?.wrapped_dek_pw && session.vault_envelope.vault_salt) {
        const dek = await unwrapDekWithPassword(
          session.vault_envelope.wrapped_dek_pw,
          password,
          session.vault_envelope.vault_salt
        );
        onAuthenticated(session, remember, dek);
        return;
      }
      // Standard cloud sync account (encryption is optional in Account Settings)
      onAuthenticated(session, remember, null);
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
        setError(err instanceof Error ? err.message : 'Could not sign in. Please try again.');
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
    const usernameCheck = validateUsernamePolicy(username);
    if (!usernameCheck.ok) {
      setError(usernameCheck.error);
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
      if (!businessType) {
        setError('Please select your Business Type from the mini-app categories');
        return;
      }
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
        icon: vendorIcon || undefined,
        business_type: businessType,
      };
    }

    setLoading(true);
    try {
      let bundle: Awaited<ReturnType<typeof createClientVaultBundle>> | null = null;
      let vaultPayload: {
        vault_salt: string;
        wrapped_dek_pw: string;
        wrapped_dek_recovery: string;
        vault_ciphertext?: string;
      } | null = null;

      if (enableE2EE) {
        bundle = await createClientVaultBundle(password);
        vaultPayload = {
          vault_salt: bundle.vaultSalt,
          wrapped_dek_pw: bundle.wrappedDekPw,
          wrapped_dek_recovery: bundle.wrappedDekRecovery,
          vault_ciphertext: '',
        };
      }

      const res = await api.signup(
        username.trim(),
        email.trim(),
        password,
        true,
        accountRole,
        vendorProfile,
        vaultPayload
      );
      if (bundle) {
        setPendingVaultDek(bundle.vaultDek);
        setPendingRecoveryKey(bundle.recoveryKey);
        setPendingAuthAfterRecovery(null);
        setShowRecoveryModal(true);
      } else {
        setPendingVaultDek(null);
        setPendingRecoveryKey('');
        setPendingAuthAfterRecovery(null);
      }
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
      let dek = pendingVaultDek;
      if (!dek && session.vault_envelope?.wrapped_dek_pw && session.vault_envelope.vault_salt) {
        dek = await unwrapDekWithPassword(
          session.vault_envelope.wrapped_dek_pw,
          password,
          session.vault_envelope.vault_salt
        );
      }
      setPendingVaultDek(null);
      onAuthenticated(session, remember, dek || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    } finally {
      setLoading(false);
    }
  };

  const finishFirebaseExchange = async (
    fbRes: FirebaseSignInResult,
    vendorProfileOverride?: VendorProfile | null
  ) => {
    const desiredRole: 'consumer' | 'vendor' = IS_BUSINESS_FLAVOR
      ? 'vendor'
      : IS_CONSUMER_FLAVOR
        ? 'consumer'
        : mode === 'signup'
          ? accountRole
          : isBusiness
            ? 'vendor'
            : 'consumer';
    let vendorPayload = vendorProfileOverride || null;
    if (!vendorPayload && desiredRole === 'vendor' && businessType && county && town.trim() && exactLocation.trim()) {
      vendorPayload = {
        shop_name: shopName.trim() || fbRes.displayName || 'My Shop',
        county,
        town: town.trim(),
        exact_location: exactLocation.trim(),
        contact_info: contactInfo.trim() || fbRes.phoneNumber || fbRes.email || undefined,
        icon: vendorIcon || undefined,
        business_type: businessType,
      };
    }

    const session = await api.signInWithFirebase({
      id_token: fbRes.idToken,
      remember,
      role: desiredRole,
      accepted_terms: true,
      vendor_profile: vendorPayload,
    });

    syncFirebaseUserDoc({
      uid: fbRes.uid,
      username: session.username,
      role: session.role,
      email: fbRes.email || session.email,
      phoneNumber: fbRes.phoneNumber || session.phone_number,
      authProvider: fbRes.provider,
      msgVisible: session.msg_visible,
    }).catch((err) => console.warn('Firestore profile sync skipped:', err));

    setPendingFirebaseAuth(null);
    onAuthenticated(session, remember, null);
  };

  const handleGoogleAuth = async () => {
    clearFeedback();
    if (mode === 'signup' && !acceptedTerms) {
      setError('Please accept the Terms of Service and Privacy Policy first');
      return;
    }
    setLoading(true);
    try {
      const fbRes = await signInWithGooglePopup();
      try {
        await finishFirebaseExchange(fbRes);
      } catch (err) {
        if (err instanceof ApiHttpError && err.code === 'vendor_profile_required') {
          setPendingFirebaseAuth(fbRes);
          setMode('firebase_vendor_setup');
          setInfo('Select your Business Type and complete your shop location to finish setting up Maze® Business.');
          return;
        }
        throw err;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in could not be completed');
    } finally {
      setLoading(false);
    }
  };

  const handleCompleteFirebaseVendor = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    if (!pendingFirebaseAuth) {
      setMode('login');
      return;
    }
    if (!businessType) {
      setError('Please select your Business Type from the mini-app categories');
      return;
    }
    if (!county || !town.trim() || !exactLocation.trim()) {
      setError('Select County, Town, and Exact Shop/Pick-up Location');
      return;
    }
    setLoading(true);
    try {
      const vendorProfile: VendorProfile = {
        shop_name: shopName.trim() || pendingFirebaseAuth.displayName || 'My Shop',
        county,
        town: town.trim(),
        exact_location: exactLocation.trim(),
        contact_info:
          contactInfo.trim() ||
          pendingFirebaseAuth.phoneNumber ||
          pendingFirebaseAuth.email ||
          undefined,
        icon: vendorIcon || undefined,
        business_type: businessType,
      };
      await finishFirebaseExchange(pendingFirebaseAuth, vendorProfile);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not finish business registration');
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
      setRecoveryKeyInput('');
      setResetEnvelope(null);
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
      let envData = resetEnvelope;
      if (!envData) {
        if (code.trim().length < 6) {
          setError('Enter the 6-digit reset code from your email');
          setLoading(false);
          return;
        }
        const fetched = await api.fetchPasswordResetEnvelope(resetIdentifier.trim(), code.trim());
        envData = {
          resetToken: fetched.reset_token,
          vaultSalt: fetched.vault_salt,
          wrappedDekRecovery: fetched.wrapped_dek_recovery,
        };
        setResetEnvelope(envData);
      }

      let newWrappedDekPw: string | undefined;
      if (envData.wrappedDekRecovery && envData.vaultSalt) {
        if (!recoveryKeyInput.trim()) {
          setError(
            'Code verified. Enter your 26-character Recovery Key to re-wrap your encrypted vault key without losing data.'
          );
          setLoading(false);
          return;
        }
        let dek: Uint8Array;
        try {
          dek = unwrapDekWithRecovery(
            envData.wrappedDekRecovery,
            recoveryKeyInput.trim(),
            envData.vaultSalt
          );
        } catch {
          setError('Recovery Key could not decrypt your vault key. Check every character group and try again.');
          setLoading(false);
          return;
        }
        try {
          newWrappedDekPw = await wrapDekWithPassword(dek, password, envData.vaultSalt);
        } finally {
          dek.fill(0);
        }
      }

      const res = await api.confirmPasswordReset(resetIdentifier.trim(), '', password, {
        resetToken: envData.resetToken,
        wrappedDekPw: newWrappedDekPw,
      });
      setUsername(res.username);
      setPassword('');
      setPassword2('');
      setCode('');
      setRecoveryKeyInput('');
      setResetEnvelope(null);
      setMode('login');
      setInfo(
        newWrappedDekPw
          ? 'Password updated & encrypted vault key re-wrapped. Sign in with your new password.'
          : 'Password updated. Sign in with your new password.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset password');
    } finally {
      setLoading(false);
    }
  };

  const glassInput = isBusiness
    ? `w-full min-h-[44px] rounded-xl border border-white/25 bg-white/15 px-3.5 py-2 text-sm text-white placeholder:text-white/60 focus:outline-none focus:ring-2 ${accentRing}`
    : `w-full min-h-[46px] rounded-2xl border border-white/45 bg-white/15 px-4 py-2.5 text-sm text-white placeholder:text-white/75 focus:outline-none focus:ring-2 ${accentRing}`;
  const glassSelect = isBusiness
    ? 'w-full min-h-[40px] rounded-xl border border-white/25 bg-slate-900/85 px-3 text-xs text-white focus:outline-none focus:ring-2 focus:ring-lime-300/40'
    : 'w-full min-h-[40px] rounded-xl border border-white/35 bg-slate-900/85 px-3 text-xs text-white focus:outline-none focus:ring-2 focus:ring-sky-300/45';
  const primaryBtn = isBusiness
    ? 'w-full min-h-[46px] rounded-xl text-slate-950 text-sm font-bold disabled:opacity-60 transition-all shadow-[0_8px_24px_rgba(16,185,129,0.35)] hover:brightness-105 active:scale-[0.99]'
    : 'w-full min-h-[48px] rounded-2xl text-white text-sm font-bold tracking-wide disabled:opacity-60 transition-all shadow-[0_10px_28px_rgba(15,23,42,0.28)] hover:brightness-105 active:scale-[0.99]';
  const primaryGradient = isBusiness
    ? {
        background: 'linear-gradient(90deg, #a3e635 0%, #10b981 100%)',
      }
    : {
        background: '#536779',
      };

  return (
    <div
      className="relative min-h-screen flex flex-col justify-between px-4 py-6 sm:px-8 lg:px-12 lg:py-10 overflow-x-hidden"
      style={{
        background: isBusiness
          ? 'radial-gradient(circle at 18% 18%, rgba(16, 185, 129, 0.42), transparent 46%), radial-gradient(circle at 85% 22%, rgba(163, 230, 53, 0.25), transparent 42%), linear-gradient(135deg, #062114 0%, #0d3622 52%, #07190e 100%)'
          : '#1D2731',
      }}
    >
      {/* Full-Viewport Compressed WebP Landscape Backdrop + Atmospheric Overlay */}
      <div className="fixed inset-0 z-0 pointer-events-none select-none overflow-hidden">
        <img
          src={isBusiness ? authBgBusiness : authBgConsumer}
          alt=""
          aria-hidden="true"
          className="w-full h-full object-cover"
        />
        <div
          className={`absolute inset-0 ${
            isBusiness
              ? 'bg-gradient-to-br from-[#061f12]/72 via-[#0f3823]/56 to-[#05160c]/78'
              : 'bg-[#111A23]/72'
          }`}
        />
      </div>

      {/* Centered Frosted Glass Auth Card */}
      <div className="relative z-10 w-full max-w-6xl mx-auto my-auto grid grid-cols-1 lg:grid-cols-[minmax(0,1.05fr)_minmax(420px,0.95fr)] items-center gap-8 lg:gap-12 py-2">
        <section className="hidden lg:flex min-h-[560px] flex-col justify-between rounded-[30px] border border-white/15 bg-white/[0.075] p-9 xl:p-11 text-white shadow-[0_24px_64px_rgba(2,6,23,0.28)] backdrop-blur-md">
          <div className="flex items-center gap-3">
            <img src={isBusiness ? '/business-icon.png' : '/icon.png'} alt="" className="h-12 w-12 rounded-2xl border border-white/25 bg-white/90 object-cover" />
            <div>
              <p className="text-sm font-bold tracking-tight">Maze®</p>
              <p className="text-[11px] text-white/65">{isBusiness ? 'Business workspace' : 'Nyumba Yangu'}</p>
            </div>
          </div>
          <div className="max-w-lg space-y-5">
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-white/55">{isBusiness ? 'For your business' : 'For everyday life'}</p>
            <h2 className="max-w-lg text-3xl xl:text-[2.65rem] font-semibold leading-[1.14] tracking-tight text-white">
              {isBusiness ? 'Your shop, stock and accounts in one place.' : 'A simpler way to organise home and everyday spending.'}
            </h2>
            <p className="max-w-md text-sm leading-7 text-white/75">
              {isBusiness
                ? 'Manage sales, purchases, stock, tax records and daily operations from one workspace.'
                : 'Plan shopping, compare prices, organise household expenses and keep your plans together.'}
            </p>
          </div>
          <p className="text-[11px] text-white/50">Secure access to your Maze account</p>
        </section>
        <div
          className={`isolate w-full ${
            mode === 'signup' && accountRole === 'vendor' ? 'max-w-2xl' : 'max-w-md lg:max-w-none'
          } transition-all duration-300 ${
            isBusiness ? 'rounded-[24px] p-5 sm:p-8 lg:p-9' : 'rounded-[28px] p-6 sm:p-8 lg:p-9'
          } text-white shadow-[0_24px_64px_rgba(2,6,23,0.55)]`}
          style={{
            backdropFilter: isBusiness ? 'blur(18px) saturate(160%)' : 'blur(22px) saturate(155%)',
            WebkitBackdropFilter: isBusiness ? 'blur(18px) saturate(160%)' : 'blur(22px) saturate(155%)',
            background: isBusiness ? 'rgba(255, 255, 255, 0.14)' : 'rgba(255, 255, 255, 0.15)',
            border: isBusiness
              ? '1px solid rgba(255, 255, 255, 0.25)'
              : '1px solid rgba(255, 255, 255, 0.52)',
          }}
        >
          {/* Brand Header + Household / Business Portal Switcher */}
          <div className="flex items-center justify-between gap-2 sm:gap-3 mb-5">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <img
                src={isBusiness ? '/business-icon.png' : '/icon.png'}
                alt={isBusiness ? 'Maze® Business icon' : 'Maze® icon'}
                className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl border border-white/30 object-cover bg-white/90 shadow-sm shrink-0"
                referrerPolicy="no-referrer"
              />
              <div className="min-w-0">
                <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white truncate">
                  {isBusiness ? 'Maze® Business' : 'Maze®'}
                </h1>
                <p className={`text-[11px] sm:text-xs text-white/80 ${isBusiness ? 'truncate' : 'whitespace-nowrap'}`}>
                  {isBusiness
                    ? 'Vendor Stock, POS & Live Shelf Prices'
                    : 'Nyumba Yangu'}
                </p>
              </div>
            </div>

            {onSwitchPortal && (
              <div className="inline-flex p-1 rounded-full bg-slate-950/35 border border-white/20 shrink-0">
                <button
                  type="button"
                  onClick={() => onSwitchPortal('consumer')}
                  className={`px-2.5 sm:px-3 py-1.5 rounded-full text-[11px] font-semibold transition-all ${
                    !isBusiness
                      ? 'bg-slate-200 text-slate-950 shadow-xs'
                      : 'text-white/80 hover:text-white'
                  }`}
                >
                  Household
                </button>
                <button
                  type="button"
                  onClick={() => onSwitchPortal('vendor')}
                  className={`px-2.5 sm:px-3 py-1.5 rounded-full text-[11px] font-semibold transition-all ${
                    isBusiness
                      ? 'bg-emerald-400 text-slate-950 shadow-xs'
                      : 'text-white/80 hover:text-white'
                  }`}
                >
                  Business
                </button>
              </div>
            )}
          </div>

          <div className="mb-5">
            <h2 className={`${!isBusiness && mode === 'login' ? 'text-2xl sm:text-[26px] tracking-tight' : 'text-lg sm:text-xl'} font-bold text-white`}>
              {mode === 'login' && (isBusiness ? 'Sign in to Maze® Business' : 'Login')}
              {mode === 'signup' &&
                (accountRole === 'vendor'
                  ? 'Create a Maze® Business account'
                  : 'Create a household account')}
              {mode === 'verify' && 'Verify your email'}
              {mode === 'set_email' && 'Add your email address'}
              {mode === 'forgot_start' && 'Reset your password'}
              {mode === 'forgot_confirm' && 'Enter reset code & new password'}
              {mode === 'firebase_vendor_setup' && 'Choose business type & shop location'}
            </h2>
            <p className="text-xs sm:text-sm text-white/80 mt-1 leading-relaxed">
              {mode === 'login' &&
                (isBusiness
                  ? 'Sign in with your account or Google to manage your business.'
                  : 'Welcome back, please login to your account')}
              {mode === 'signup' && 'Create an account with a 6-digit email code or continue with Google.'}
              {mode === 'verify' &&
                `Enter the 6-digit code sent to ${maskedEmail || 'your email'}. Valid for 15 minutes.`}
              {mode === 'set_email' && 'Verify an email address once to protect account recovery.'}
              {mode === 'forgot_start' &&
                'Enter your username or verified email to receive a 6-digit reset code.'}
              {mode === 'forgot_confirm' && `Enter the 6-digit code sent to ${maskedEmail || 'your email'}.`}
              {mode === 'firebase_vendor_setup' &&
                'Select your business category and shop location.'}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-4 rounded-xl border border-red-300/50 bg-red-950/75 px-3.5 py-2.5 text-xs sm:text-sm text-red-100"
            >
              {error}
            </div>
          )}

          {info && (
            <div
              className={`mb-4 rounded-xl border px-3.5 py-2.5 text-xs sm:text-sm ${
                isBusiness
                  ? 'border-lime-300/40 bg-emerald-950/75 text-lime-100'
                  : 'border-sky-300/45 bg-sky-950/75 text-sky-100'
              }`}
            >
              {info}
            </div>
          )}

          {mode === 'login' && (
            <form onSubmit={handleSignIn} className="space-y-4">
              {isBusiness ? (
                <>
                  <div>
                    <label htmlFor="auth-username" className="block text-xs font-semibold text-white/90 mb-1.5">
                      Username
                    </label>
                    <input
                      id="auth-username"
                      type="text"
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className={glassInput}
                      placeholder="Your username"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label htmlFor="auth-password" className="block text-xs font-semibold text-white/90">
                        Password
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          clearFeedback();
                          setResetIdentifier(username);
                          setMode('forgot_start');
                        }}
                        className={`text-xs font-semibold ${accentText} hover:underline`}
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        id="auth-password"
                        type={showPass ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        className={`${glassInput} pr-11`}
                        placeholder="Minimum 8 characters"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        aria-label={showPass ? 'Hide password' : 'Show password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-white/75 hover:text-white"
                      >
                        {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <div className="relative">
                    <label htmlFor="auth-username" className="sr-only">
                      Username
                    </label>
                    <input
                      id="auth-username"
                      type="text"
                      autoComplete="username"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className={`${glassInput} pr-11`}
                      placeholder="Username"
                    />
                    <User
                      className="w-4 h-4 text-white/80 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                      aria-hidden="true"
                    />
                  </div>

                  <div className="relative">
                    <label htmlFor="auth-password" className="sr-only">
                      Password
                    </label>
                    <input
                      id="auth-password"
                      type={showPass ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className={`${glassInput} pr-11`}
                      placeholder="Password"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      aria-label={showPass ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-white/80 hover:text-white"
                    >
                      {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </>
              )}

              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2.5 text-xs sm:text-sm text-white/90 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                    className={`h-4 w-4 rounded border-white/50 bg-white/15 ${accentCheckbox}`}
                  />
                  <span>{isBusiness ? 'Keep me signed in on this device' : 'Remember me'}</span>
                </label>

                {!isBusiness && (
                  <button
                    type="button"
                    onClick={() => {
                      clearFeedback();
                      setResetIdentifier(username);
                      setMode('forgot_start');
                    }}
                    className={`text-xs font-semibold ${accentText} hover:underline`}
                  >
                    Forgot password?
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={loading}
                style={primaryGradient}
                className={primaryBtn}
              >
                {loading ? 'Signing in...' : isBusiness ? 'Sign in' : 'Login'}
              </button>

              {!isBusiness && (
                <div className="text-center text-xs sm:text-sm text-white/85">
                  Don&apos;t have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      clearFeedback();
                      setPassword('');
                      setPassword2('');
                      setMode('signup');
                    }}
                    className="font-bold text-white hover:text-sky-200 hover:underline"
                  >
                    Sign up
                  </button>
                </div>
              )}

              <div className="relative py-1 flex items-center gap-2 text-[11px] text-white/60">
                <div className="flex-1 h-px bg-white/20" />
                <span>or continue with</span>
                <div className="flex-1 h-px bg-white/20" />
              </div>

              <div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleGoogleAuth}
                  className={`w-full min-h-[44px] ${isBusiness ? 'rounded-xl' : 'rounded-2xl'} border border-white/25 bg-white/95 hover:bg-white text-slate-900 text-xs sm:text-sm font-bold flex items-center justify-center gap-2.5 shadow-xs transition-all cursor-pointer disabled:opacity-60`}
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.74-2.5 1.18-4.22 1.18-3.24 0-5.99-2.18-6.97-5.12H1.03v3.14C3.04 21.18 7.21 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.03 14.05c-.25-.74-.39-1.53-.39-2.35s.14-1.61.39-2.35V6.21H1.03A11.98 11.98 0 0 0 0 11.7c0 1.94.46 3.77 1.03 5.49l4-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.79 0 3.4.62 4.67 1.83l3.5-3.5C18.07 1.19 15.3 0 12 0 7.21 0 3.04 2.82 1.03 6.21l4 3.14c.98-2.94 3.73-5.12 6.97-5.12Z"
                    />
                  </svg>
                  Continue with Google
                </button>
              </div>

              {isBusiness && (
                <div className="pt-1 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      clearFeedback();
                      setPassword('');
                      setPassword2('');
                      setMode('signup');
                    }}
                    className={`text-xs sm:text-sm font-semibold ${accentText} hover:underline min-h-[38px]`}
                  >
                    New here? Create an account
                  </button>
                </div>
              )}
            </form>
          )}

          {mode === 'signup' && (
            <form onSubmit={handleSignup} className="space-y-4">
              {/* Account type selector (only shown in unified web app) */}
              {IS_UNIFIED_FLAVOR && (
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setAccountRole('consumer')}
                    className={`min-h-[42px] rounded-xl border text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
                      accountRole === 'consumer'
                        ? isBusiness
                          ? 'border-lime-300/70 bg-white/25 text-white shadow-xs'
                          : 'border-sky-300/80 bg-sky-500/25 text-white shadow-xs'
                        : 'border-white/20 bg-white/5 text-white/75 hover:bg-white/15'
                    }`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    Household Member
                  </button>
                  <button
                    type="button"
                    onClick={() => setAccountRole('vendor')}
                    className={`min-h-[42px] rounded-xl border text-xs font-semibold transition-all flex items-center justify-center gap-1.5 ${
                      accountRole === 'vendor'
                        ? 'border-lime-300/70 bg-emerald-500/35 text-white shadow-xs'
                        : 'border-white/20 bg-white/5 text-white/75 hover:bg-white/15'
                    }`}
                  >
                    <Store className="w-3.5 h-3.5" />
                    Business Vendor
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-white/90 mb-1.5">Username</label>
                  <input
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className={glassInput}
                    placeholder="2-30 characters"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-white/90 mb-1.5">Email</label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-white/60 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className={`${glassInput} pl-9 pr-3`}
                      placeholder="you@example.com"
                    />
                  </div>
                </div>
              </div>

              {accountRole === 'vendor' && (
                <div className="space-y-3">
                  <BusinessTypeSelectorGrid
                    variant="dark"
                    compact
                    activeType={businessType}
                    saving={loading}
                    title="Select Business Type *"
                    subtitle="Choose the category that best fits your business."
                    onSelect={setBusinessType}
                  />

                  <div className="rounded-2xl border border-white/25 bg-slate-950/45 p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className={`text-xs font-bold ${accentText}`}>
                        Shop Location &amp; Store Identity *
                      </p>
                      <button
                        type="button"
                        disabled={gpsLoading}
                        onClick={handleDetectVendorGps}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-lime-300/40 bg-emerald-950/60 hover:bg-emerald-900/80 text-lime-200 text-[11px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-60"
                      >
                        <LocateFixed className="w-3.5 h-3.5 shrink-0" />
                        <span>{gpsLoading ? 'Locating...' : 'Use GPS Location'}</span>
                      </button>
                    </div>
                    {gpsNotice && (
                      <p className="text-[11px] text-lime-200/95 bg-emerald-950/60 border border-lime-300/25 rounded-lg px-2.5 py-1.5">
                        {gpsNotice}
                      </p>
                    )}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-xs font-medium text-white/85 mb-1">
                        Shop Name (Optional)
                      </label>
                      <input
                        type="text"
                        value={shopName}
                        onChange={(e) => setShopName(e.target.value)}
                        placeholder="Defaults to username"
                        className="w-full min-h-[40px] rounded-xl border border-white/25 bg-white/15 px-3 text-xs text-white placeholder:text-white/55"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-white/85 mb-1">
                        Contact Phone / Email (Optional)
                      </label>
                      <input
                        type="text"
                        value={contactInfo}
                        onChange={(e) => setContactInfo(e.target.value)}
                        placeholder="+254 7..."
                        className="w-full min-h-[40px] rounded-xl border border-white/25 bg-white/15 px-3 text-xs text-white placeholder:text-white/55"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-white/85 mb-1">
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
                        className={glassSelect}
                      >
                        {KENYA_COUNTIES.map((c) => (
                          <option key={c.code} value={c.name}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-white/85 mb-1">
                        Town / Centre *
                      </label>
                      <LocationSearchSelect
                        value={town}
                        county={county}
                        onChange={(nextTown, matchedCounty) => {
                          setTown(nextTown);
                          if (!county && matchedCounty) setCounty(matchedCounty);
                        }}
                        variant="dark"
                        allowCustom
                        placeholder="Search town..."
                        ariaLabel="Town or Centre"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-white/85 mb-1">
                      Exact Street / Building / Estate Location *
                    </label>
                    <input
                      type="text"
                      value={exactLocation}
                      onChange={(e) => setExactLocation(e.target.value)}
                      placeholder="e.g. Kimathi St, Stall 14"
                      className="w-full min-h-[40px] rounded-xl border border-white/25 bg-white/15 px-3 text-xs text-white placeholder:text-white/55"
                    />
                  </div>
                  <div className="bg-white rounded-2xl text-slate-900 isolate shadow-sm">
                    <StoreIconPicker
                      value={vendorIcon}
                      shopName={shopName || username || 'Your Store'}
                      onChange={setVendorIcon}
                      compact
                    />
                  </div>
                </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-white/90 mb-1.5">
                    Password (min 8)
                  </label>
                  <div className="relative">
                    <input
                      type={showPass ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className={`${glassInput} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      aria-label={showPass ? 'Hide password' : 'Show password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-white/75 hover:text-white"
                    >
                      {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-white/90 mb-1.5">
                    Repeat password
                  </label>
                  <input
                    type={showPass ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password2}
                    onChange={(e) => setPassword2(e.target.value)}
                    className={glassInput}
                  />
                </div>
              </div>

              <label className="flex items-start gap-2.5 text-xs text-white/90 cursor-pointer rounded-xl border border-white/15 bg-white/10 p-2.5">
                <input
                  type="checkbox"
                  checked={enableE2EE}
                  onChange={(e) => setEnableE2EE(e.target.checked)}
                  className={`mt-0.5 h-4 w-4 rounded border-white/40 bg-white/15 ${accentCheckbox}`}
                />
                <span>
                  <strong className="text-white">Enable optional End-to-End Encryption</strong>{' '}
                  <span className="text-white/75">
                    (Zero-knowledge client vault with a 26-character Recovery Key; you can turn this on or off anytime in Account Settings.)
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs text-white/85 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className={`mt-0.5 h-4 w-4 rounded border-white/40 bg-white/15 ${accentCheckbox}`}
                />
                <span>
                  I agree to the{' '}
                  <button
                    type="button"
                    onClick={() => setLegalTab('terms')}
                    className={`${accentText} underline font-semibold`}
                  >
                    Terms of Service
                  </button>{' '}
                  and{' '}
                  <button
                    type="button"
                    onClick={() => setLegalTab('privacy')}
                    className={`${accentText} underline font-semibold`}
                  >
                    Privacy Policy
                  </button>
                  .
                </span>
              </label>

              <p className="text-[11px] text-white/70 leading-relaxed">
                Verified via 6-digit email code or Google. Kenya Data Protection Act, 2019 compliant.
              </p>

              <button
                type="submit"
                disabled={loading}
                style={primaryGradient}
                className={primaryBtn}
              >
                {loading ? 'Sending code...' : 'Create account & send code'}
              </button>

              <div>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleGoogleAuth}
                  className={`w-full min-h-[42px] ${isBusiness ? 'rounded-xl' : 'rounded-2xl'} border border-white/25 bg-white/95 hover:bg-white text-slate-900 text-xs sm:text-sm font-bold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60`}
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.74-2.5 1.18-4.22 1.18-3.24 0-5.99-2.18-6.97-5.12H1.03v3.14C3.04 21.18 7.21 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.03 14.05c-.25-.74-.39-1.53-.39-2.35s.14-1.61.39-2.35V6.21H1.03A11.98 11.98 0 0 0 0 11.7c0 1.94.46 3.77 1.03 5.49l4-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.79 0 3.4.62 4.67 1.83l3.5-3.5C18.07 1.19 15.3 0 12 0 7.21 0 3.04 2.82 1.03 6.21l4 3.14c.98-2.94 3.73-5.12 6.97-5.12Z"
                    />
                  </svg>
                  Continue with Google
                </button>
              </div>

              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('login');
                  }}
                  className="text-xs sm:text-sm font-medium text-white/85 hover:text-white hover:underline min-h-[38px]"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          )}

          {mode === 'set_email' && (
            <form onSubmit={handleSetEmail} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-white/90 mb-1.5">
                  Email address
                </label>
                <input
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className={glassInput}
                  placeholder="you@example.com"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                style={primaryGradient}
                className={primaryBtn}
              >
                {loading ? 'Sending code...' : 'Send 6-digit code'}
              </button>
              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('login');
                  }}
                  className="text-xs sm:text-sm font-medium text-white/85 hover:text-white hover:underline min-h-[38px]"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          )}

          {mode === 'verify' && (
            <form onSubmit={handleVerify} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-white/90 mb-1.5">
                  6-digit verification code
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                  className={`${glassInput} text-center font-mono text-lg tracking-widest`}
                  placeholder="000000"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                style={primaryGradient}
                className={primaryBtn}
              >
                {loading ? 'Verifying...' : 'Verify & sign in'}
              </button>
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  disabled={loading || cooldown > 0}
                  onClick={handleResend}
                  className={`text-xs font-semibold ${accentText} hover:underline min-h-[36px] disabled:text-white/40 disabled:no-underline`}
                >
                  {cooldown > 0 ? `Resend code (${cooldown}s)` : 'Send a new code'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('login');
                  }}
                  className="text-xs font-medium text-white/80 hover:text-white hover:underline min-h-[36px]"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          )}

          {mode === 'forgot_start' && (
            <form onSubmit={handleForgotStart} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-white/90 mb-1.5">
                  Username or verified email
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-white/60 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={resetIdentifier}
                    onChange={(e) => setResetIdentifier(e.target.value)}
                    className={`${glassInput} pl-10`}
                    placeholder="Username or you@example.com"
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                style={primaryGradient}
                className={primaryBtn}
              >
                {loading ? 'Sending reset code...' : 'Send 6-digit reset code'}
              </button>
              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('login');
                  }}
                  className="text-xs sm:text-sm font-medium text-white/85 hover:text-white hover:underline min-h-[38px]"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          )}

          {mode === 'forgot_confirm' && (
            <form onSubmit={handleForgotConfirm} className="space-y-4">
              {!resetEnvelope ? (
                <div>
                  <label className="block text-xs font-semibold text-white/90 mb-1.5">
                    6-digit reset code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D+/g, '').slice(0, 6))}
                    className={`${glassInput} text-center font-mono text-lg tracking-widest`}
                    placeholder="000000"
                  />
                </div>
              ) : (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                    isBusiness
                      ? 'border-lime-300/35 bg-lime-300/10 text-lime-200'
                      : 'border-sky-300/40 bg-sky-400/15 text-sky-100'
                  }`}
                >
                  Email code verified. Enter your Recovery Key below to re-wrap your encrypted vault key.
                </div>
              )}

              {Boolean(resetEnvelope?.wrappedDekRecovery) && (
                <div>
                  <label className="block text-xs font-semibold text-white/90 mb-1.5">
                    Recovery Key (required for encrypted vault accounts)
                  </label>
                  <input
                    type="text"
                    value={recoveryKeyInput}
                    onChange={(e) => setRecoveryKeyInput(e.target.value.toUpperCase())}
                    className={`${glassInput} font-mono text-xs tracking-wider`}
                    placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XX"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-white/90 mb-1.5">
                  New password (min 8 characters)
                </label>
                <input
                  type={showPass ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className={glassInput}
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-white/90 mb-1.5">
                  Confirm new password
                </label>
                <input
                  type={showPass ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password2}
                  onChange={(e) => setPassword2(e.target.value)}
                  className={glassInput}
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                style={primaryGradient}
                className={primaryBtn}
              >
                {loading
                  ? 'Updating password...'
                  : resetEnvelope?.wrappedDekRecovery
                    ? 'Re-wrap & reset password'
                    : 'Verify code & reset password'}
              </button>
              <div className="flex items-center justify-between pt-1">
                <button
                  type="button"
                  disabled={loading || cooldown > 0}
                  onClick={() => handleForgotStart()}
                  className={`text-xs font-semibold ${accentText} hover:underline min-h-[36px] disabled:text-white/40 disabled:no-underline`}
                >
                  {cooldown > 0 ? `Resend reset code (${cooldown}s)` : 'Resend reset code'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setMode('login');
                  }}
                  className="text-xs font-medium text-white/80 hover:text-white hover:underline min-h-[36px]"
                >
                  Back to sign in
                </button>
              </div>
            </form>
          )}

          {mode === 'firebase_vendor_setup' && (
            <form onSubmit={handleCompleteFirebaseVendor} className="space-y-4">
              <BusinessTypeSelectorGrid
                variant="dark"
                compact
                activeType={businessType}
                saving={loading}
                title="Select Business Type *"
                subtitle="Choose your business category."
                onSelect={setBusinessType}
              />
              <div className="rounded-2xl border border-white/25 bg-slate-950/45 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className={`text-xs font-bold ${accentText}`}>Shop Location &amp; Store Identity *</p>
                  <button
                    type="button"
                    disabled={gpsLoading}
                    onClick={handleDetectVendorGps}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-lime-300/40 bg-emerald-950/60 hover:bg-emerald-900/80 text-lime-200 text-[11px] font-semibold whitespace-nowrap shrink-0 disabled:opacity-60"
                  >
                    <LocateFixed className="w-3.5 h-3.5 shrink-0" />
                    <span>{gpsLoading ? 'Locating...' : 'Use GPS Location'}</span>
                  </button>
                </div>
                {gpsNotice && (
                  <p className="text-[11px] text-lime-200/95 bg-emerald-950/60 border border-lime-300/25 rounded-lg px-2.5 py-1.5">
                    {gpsNotice}
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs font-medium text-white/85 mb-1">
                      Shop / Business Name
                    </label>
                    <input
                      type="text"
                      value={shopName}
                      onChange={(e) => setShopName(e.target.value)}
                      placeholder={pendingFirebaseAuth?.displayName || 'Your Shop Name'}
                      className="w-full min-h-[40px] rounded-xl border border-white/25 bg-white/15 px-3 text-xs text-white placeholder:text-white/55"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-white/85 mb-1">
                      Contact Phone / Email
                    </label>
                    <input
                      type="text"
                      value={contactInfo}
                      onChange={(e) => setContactInfo(e.target.value)}
                      placeholder="+254 7..."
                      className="w-full min-h-[40px] rounded-xl border border-white/25 bg-white/15 px-3 text-xs text-white placeholder:text-white/55"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-white/85 mb-1">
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
                      className={glassSelect}
                    >
                      {KENYA_COUNTIES.map((c) => (
                        <option key={c.code} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-white/85 mb-1">
                      Town / Centre *
                    </label>
                    <LocationSearchSelect
                      value={town}
                      county={county}
                      onChange={(nextTown, matchedCounty) => {
                        setTown(nextTown);
                        if (!county && matchedCounty) setCounty(matchedCounty);
                      }}
                      variant="dark"
                      allowCustom
                      placeholder="Search town..."
                      ariaLabel="Town or Centre"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-white/85 mb-1">
                    Exact Street / Building / Estate Location *
                  </label>
                  <input
                    type="text"
                    value={exactLocation}
                    onChange={(e) => setExactLocation(e.target.value)}
                    placeholder="e.g. Kimathi St, Stall 14"
                    className="w-full min-h-[40px] rounded-xl border border-white/25 bg-white/15 px-3 text-xs text-white placeholder:text-white/55"
                  />
                </div>
                <div className="bg-white rounded-2xl text-slate-900 isolate shadow-sm">
                  <StoreIconPicker
                    value={vendorIcon}
                    shopName={shopName || pendingFirebaseAuth?.displayName || 'Your Store'}
                    onChange={setVendorIcon}
                    compact
                  />
                </div>
              </div>
              <button
                type="submit"
                disabled={loading}
                style={primaryGradient}
                className={primaryBtn}
              >
                {loading ? 'Completing setup...' : 'Finish Maze® Business setup'}
              </button>
              <div className="text-center">
                <button
                  type="button"
                  onClick={() => {
                    setPendingFirebaseAuth(null);
                    setMode('login');
                  }}
                  className="text-xs font-medium text-white/80 hover:text-white hover:underline"
                >
                  Cancel &amp; return to sign in
                </button>
              </div>
            </form>
          )}

          {/* Kenya Data Protection Act, 2019 Notice & Legal Links */}
          <div className="mt-6 pt-4 border-t border-white/20 space-y-2.5">
            <div className="flex items-start gap-2 text-[11px] text-white/80 leading-relaxed">
              <ShieldCheck className={`w-4 h-4 ${accentText} shrink-0 mt-0.5`} />
              <span>
                Kenya Data Protection Act, 2019 compliant · Compact &lt;15 MB apps synced across Web, Android &amp; Windows.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-white/75">
              <button
                type="button"
                onClick={() => setLegalTab('setup')}
                className={`inline-flex items-center gap-1 ${accentText} hover:underline font-medium min-h-[30px]`}
              >
                <HelpCircle className="w-3.5 h-3.5" />
                Setup &amp; Apps
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setLegalTab('privacy')}
                className="hover:text-white hover:underline min-h-[30px]"
              >
                Privacy Policy
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => setLegalTab('terms')}
                className="hover:text-white hover:underline min-h-[30px]"
              >
                Terms &amp; EULA
              </button>
              {onOpenDownloads && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={onOpenDownloads}
                    className={`inline-flex items-center gap-1 ${accentText} font-semibold hover:underline min-h-[30px]`}
                  >
                    <Smartphone className="w-3 h-3" />
                    .apk / .exe
                  </button>
                </>
              )}
              {onOpenMall && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={onOpenMall}
                    className={`inline-flex items-center gap-1 ${accentText} font-semibold hover:underline min-h-[30px]`}
                  >
                    <Store className="w-3 h-3" />
                    Maze® Mall
                  </button>
                </>
              )}
              {!isInstalled && isInstallable && (
                <>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={install}
                    className={`${accentText} font-semibold hover:underline min-h-[30px]`}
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
                    className={`${accentText} font-semibold hover:underline min-h-[30px]`}
                  >
                    Install on iOS
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      <footer className="relative z-10 max-w-5xl w-full mx-auto mt-6 pt-3 border-t border-white/15 flex flex-wrap items-center justify-between gap-2 text-[11px] text-white/75">
        <span>{COPYRIGHT_NOTICE}</span>
        <span>
          {COMPANY_NAME} · {COMPANY_ADDRESS} · Support: {SUPPORT_EMAIL} / {SUPPORT_PHONE}
        </span>
      </footer>

      {legalTab && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl bg-white rounded-3xl border border-slate-200 flex flex-col max-h-[85vh] shadow-2xl">
            <div className="p-5 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="grid grid-cols-3 sm:flex sm:flex-wrap items-stretch gap-1.5 min-w-0 flex-1">
                {(['setup', 'privacy', 'terms'] as const).map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setLegalTab(tab)}
                    className={`px-2.5 sm:px-3.5 py-2 rounded-xl text-xs font-semibold min-w-0 truncate text-center transition-colors ${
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
            <div className="p-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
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
                {legalTab === 'setup' && (
                  <button
                    type="button"
                    onClick={() =>
                      downloadTextPdf(
                        'Maze Household & Business - Complete User Handbook',
                        `Release v${policies.latest_android_version} | Custom Guides for All 21 Business Types`,
                        [
                          {
                            heading: 'Complete User Handbook & 21 Business Type Guides',
                            body: buildFullUserManualText(),
                          },
                        ],
                        'Maze_Complete_User_Handbook.pdf'
                      )
                    }
                    className="px-3.5 py-2 rounded-xl border border-blue-300 bg-blue-50 text-xs font-semibold text-[#1F5FCF] hover:bg-blue-100"
                  >
                    Full 21-Type Handbook PDF
                  </button>
                )}
              </div>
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

      <RecoveryKeyModal
        open={showRecoveryModal}
        username={username.trim() || pendingAuthAfterRecovery?.session.username || 'Account'}
        recoveryKey={pendingRecoveryKey}
        onConfirmSaved={() => {
          setShowRecoveryModal(false);
          setPendingRecoveryKey('');
          if (pendingAuthAfterRecovery) {
            const { session: nextSess, remember: nextRem, dek } = pendingAuthAfterRecovery;
            setPendingAuthAfterRecovery(null);
            onAuthenticated(nextSess, nextRem, dek);
          }
        }}
      />
    </div>
  );
};
