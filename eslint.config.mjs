import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'android/**/*', 'ios/**/*', 'electron-dist/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
