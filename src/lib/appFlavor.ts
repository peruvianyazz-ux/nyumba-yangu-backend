export type AppFlavor = 'consumer' | 'business' | 'unified';

const RAW_FLAVOR = String(import.meta.env.VITE_APP_FLAVOR || 'unified')
  .trim()
  .toLowerCase();

export const APP_FLAVOR: AppFlavor =
  RAW_FLAVOR === 'business'
    ? 'business'
    : RAW_FLAVOR === 'consumer'
      ? 'consumer'
      : 'unified';

export const IS_BUSINESS_FLAVOR = APP_FLAVOR === 'business';
export const IS_CONSUMER_FLAVOR = APP_FLAVOR === 'consumer';
export const IS_UNIFIED_FLAVOR = APP_FLAVOR === 'unified';
