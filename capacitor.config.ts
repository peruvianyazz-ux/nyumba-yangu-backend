const flavor = String(
  process.env.MAZE_APP_FLAVOR || process.env.VITE_APP_FLAVOR || 'consumer'
)
  .trim()
  .toLowerCase();
const isBusiness = flavor === 'business';

const config = {
  appId: isBusiness ? 'com.mazetechnologies.maze.business' : 'com.mazetechnologies.maze',
  appName: isBusiness ? 'Maze Business' : 'Maze',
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

