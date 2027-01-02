import type { Env } from '../../index.ts';
import type { WorkerModule } from '../registry.ts';
import { jsonResponse } from '../_shared/guards.ts';
import { buildProductImagePrompt, isRestrictedProductImage } from './prompt.ts';

const PRODUCT_IMAGE_MODEL = '@cf/black-forest-labs/flux-2-klein-4b';
const MAX_IMAGE_BASE64_CHARS = 8_000_000;

const PRODUCT_IMAGE_COOLDOWN_MS = 20_000;
const recentGenerationAt = new Map<string, number>();

async function checkGenerationCooldown(request: Request): Promise<boolean> {
  const credential =
    request.headers.get('authorization') ||
    request.headers.get('cookie') ||
    request.headers.get('cf-connecting-ip') ||
    'authenticated-session';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(credential));
  const key = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const now = Date.now();

  for (const [entryKey, createdAt] of recentGenerationAt) {
    if (now - createdAt >= PRODUCT_IMAGE_COOLDOWN_MS) recentGenerationAt.delete(entryKey);
  }
  const lastGeneratedAt = recentGenerationAt.get(key);
  if (lastGeneratedAt && now - lastGeneratedAt < PRODUCT_IMAGE_COOLDOWN_MS) return true;

  recentGenerationAt.set(key, now);
  if (recentGenerationAt.size > 2_000) {
    const oldestKey = recentGenerationAt.keys().next();
    if (!oldestKey.done) recentGenerationAt.delete(oldestKey.value);
  }
  return false;
}

export const productImagesModule: WorkerModule = {
  name: 'product-images',
  register(router) {
    router.post('/api/v2/business/product-images/generate', async ({ request, env }) => {
      if (!env.AI) {
        return jsonResponse(
          { error: 'Product image generation is not enabled for this Worker environment.' },
          503
        );
      }

      const contentLength = Number(request.headers.get('content-length') || 0);
      if (contentLength > 4096) {
        return jsonResponse({ error: 'The product image request is too large.' }, 413);
      }

      const body = await request.json().catch(() => null) as Record<string, unknown> | null;
      const product = typeof body?.product === 'string' ? body.product : '';
      const category = typeof body?.category === 'string' ? body.category : '';
      if (!product.trim()) {
        return jsonResponse({ error: 'Enter a product name before generating an image.' }, 400);
      }
      if (isRestrictedProductImage(product, category)) {
        return jsonResponse(
          { error: 'For medicines and regulated agrovet products, attach an authentic supplier or manufacturer photo instead.' },
          422
        );
      }

      let prompt: string;
      try {
        prompt = buildProductImagePrompt(product, category);
      } catch {
        return jsonResponse({ error: 'Enter a valid product name before generating an image.' }, 400);
      }

      if (await checkGenerationCooldown(request)) {
        return jsonResponse(
          { error: 'Please wait a few seconds before generating another product photo.' },
          429
        );
      }

      const form = new FormData();
      form.append('prompt', prompt);
      form.append('width', '1024');
      form.append('height', '1024');
      const multipartRequest = new Response(form);
      const contentType = multipartRequest.headers.get('content-type');
      if (!multipartRequest.body || !contentType) {
        return jsonResponse({ error: 'Unable to prepare the image generation request.' }, 500);
      }

      try {
        const result = await env.AI.run(PRODUCT_IMAGE_MODEL, {
          multipart: { body: multipartRequest.body, contentType },
        });
        const imageBase64 = String(result?.image || '').replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
        if (!imageBase64 || imageBase64.length > MAX_IMAGE_BASE64_CHARS || !/^[A-Za-z0-9+/]+={0,2}$/.test(imageBase64)) {
          return jsonResponse({ error: 'The image model returned an invalid image. Please try again.' }, 502);
        }
        const prefix = atob(imageBase64.slice(0, 16));
        const isPng = prefix.charCodeAt(0) === 0x89 && prefix.charCodeAt(1) === 0x50 &&
          prefix.charCodeAt(2) === 0x4e && prefix.charCodeAt(3) === 0x47;
        return jsonResponse({
          image_base64: imageBase64,
          mime_type: isPng ? 'image/png' : 'image/jpeg',
          model: PRODUCT_IMAGE_MODEL,
        });
      } catch {
        console.error('[product-images] Workers AI generation failed');
        return jsonResponse({ error: 'Image generation is temporarily unavailable. Please try again.' }, 502);
      }
    });
  },
};
