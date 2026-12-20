import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

test('AuthScreen renders the sign-in form with its submit handler and desktop card width', async () => {
  const vite = await createServer({
    server: { middlewareMode: true },
    appType: 'custom',
  });

  try {
    const { AuthScreen } = await vite.ssrLoadModule('/src/components/AuthScreen.tsx');
    const html = renderToStaticMarkup(
      React.createElement(AuthScreen, {
        portal: 'consumer',
        onAuthenticated: () => {},
      })
    );

    assert.match(html, /<form[^>]*class="space-y-4"/);
    assert.match(html, /placeholder="Username"/);
    assert.match(html, /placeholder="Password"/);
    assert.match(html, /type="submit"/);
    assert.match(html, /lg:max-w-\[440px\]/);

    const source = fs.readFileSync(new URL('./AuthScreen.tsx', import.meta.url), 'utf8');
    assert.match(source, /const handleSignIn = async/);
    assert.match(source, /<form onSubmit=\{handleSignIn\}/);
    assert.match(source, /const handleSignup = async/);
    assert.match(source, /<form onSubmit=\{handleSignup\}/);
    assert.ok(source.includes('{mode === \'login\' && <div className="lg:hidden">{errorMessage}</div>}'));
    assert.ok(source.includes('<div className="hidden lg:block">{errorMessage}</div>'));

    const loginStart = source.indexOf('<form onSubmit={handleSignIn}');
    const inlineError = source.indexOf('{errorMessage}', loginStart);
    const rememberRow = source.indexOf('<div className="flex items-center justify-between gap-2">', loginStart);
    assert.ok(loginStart >= 0 && inlineError > loginStart && inlineError < rememberRow);
  } finally {
    await vite.close();
  }
});
