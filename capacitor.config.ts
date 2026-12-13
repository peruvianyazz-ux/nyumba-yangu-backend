import { validateFrontendBuildEnv } from './src/shared/frontendEnv.ts';

const flavor = String(
  process.env.MAZE_APP_FLAVOR || process.env.VITE_APP_FLAVOR || 'consumer'
)
  .trim()
  .toLowerCase();
const isBusiness = flavor === 'business';

const hasExplicitAppEnv = Boolean(
  String(process.env.MAZE_APP_ENV || process.env.VITE_APP_ENV || '').trim()
);
if (hasExplicitAppEnv) {
  const envCheck = validateFrontendBuildEnv(process.env, {
    requireAppEnv: true,
    isNativeShell: true,
  });
  if (!envCheck.ok) {
    throw new Error(
      `Invalid Capacitor environment configuration:\n${envCheck.errors.join('\n')}`
    );
  }
}

const rawAppEnv = String(
  process.env.MAZE_APP_ENV || process.env.VITE_APP_ENV || 'production'
)
  .trim()
  .toLowerCase();
const envSuffix =
  rawAppEnv === 'staging' || rawAppEnv === 'preview' ? `.${rawAppEnv}` : '';
const nameSuffix =
  rawAppEnv === 'staging'
    ? ' (Staging)'
    : rawAppEnv === 'preview'
      ? ' (Preview)'
      : '';

const config = {
  appId: `${isBusiness ? 'com.mazetechnologies.maze.business' : 'com.mazetechnologies.maze'}${envSuffix}`,
  appName: `${isBusiness ? 'Maze Business' : 'Maze'}${nameSuffix}`,
  webDir: 'dist',
  bundledWebRuntime: false,
  server: {
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    backgroundColor: isBusiness ? '#ECFDF5' : '#F5F7FA',
  },
};

export default config;
