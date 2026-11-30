"""Vercel entry point. Vercel loads the `app` variable from this file."""

import os
import re
import time

# Vercel servers run on UTC; without this, "today" would be wrong just after midnight.
os.environ["TZ"] = os.environ.get("APP_TIMEZONE") or "Africa/Nairobi"
if hasattr(time, "tzset"):
    time.tzset()

import flet as ft
import flet_web
from fastapi.responses import FileResponse, Response
from fastapi.routing import APIRoute

from household_app import main
import sync_api

ASSETS_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "assets")

# CanvasKit is the most widely supported drawing engine. no_cdn=False makes the browser fetch its
# big engine file (about 7 MB) from Google's fast network instead of through this Vercel function,
# where every file request can start a slow new server.
app = ft.run(main, export_asgi_app=True, assets_dir=ASSETS_DIR, no_cdn=False,
             web_renderer=ft.WebRenderer.CANVAS_KIT)


def manifest():
    # Served directly: Flet would otherwise replace the app name in it with a blank value.
    return FileResponse(os.path.join(ASSETS_DIR, "manifest.json"), media_type="application/manifest+json")


def _asset_file(name: str, fallback: str | None = None):
    safe = os.path.basename(name)
    candidates = [
        os.path.join(ASSETS_DIR, safe),
        os.path.join(ASSETS_DIR, "icons", safe),
        os.path.join(flet_web.get_package_web_dir(), safe.lower()),
        os.path.join(flet_web.get_package_web_dir(), "icons", safe.lower()),
    ]
    if fallback:
        candidates.append(os.path.join(ASSETS_DIR, fallback))
    for path in candidates:
        if os.path.isfile(path):
            return FileResponse(path)
    return Response(status_code=404)


def icon(name: str):
    return _asset_file(name)


def root_favicon():
    return _asset_file("favicon.png", fallback="icon.png")


def root_icon():
    return _asset_file("icon.png")


def root_splash():
    return _asset_file("splash.png", fallback="icon.png")


def root_splash_android():
    return _asset_file("splash_android.png", fallback="splash.png")


_SPLASH_OVERLAY = """
<div id="maze-splash" style="position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#F5F7FA;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;transition:opacity .35s ease;">
  <img src="/splash.png" alt="Maze®" style="width:112px;height:112px;border-radius:26px;object-fit:cover;box-shadow:0 10px 30px rgba(0,0,0,.10);" />
  <div style="margin-top:16px;font-size:24px;font-weight:700;color:#111827;letter-spacing:-0.3px;">Maze&reg;</div>
  <div style="margin-top:4px;font-size:13px;color:#4B5563;">Nyumba Yangu &middot; Home manager</div>
  <div style="position:fixed;bottom:22px;font-size:11px;color:#6B7280;">&copy; 2026 Maze Technologies Limited. All rights reserved.</div>
</div>
<script>
(function(){
  function hideSplash(){
    var el = document.getElementById('maze-splash');
    if(!el) return;
    el.style.opacity = '0';
    setTimeout(function(){ if(el && el.parentNode) el.parentNode.removeChild(el); }, 380);
  }
  var ticks = 0;
  var iv = setInterval(function(){
    ticks++;
    if(document.querySelector('flt-glass-pane,flutter-view,canvas') || ticks > 28){
      clearInterval(iv);
      setTimeout(hideSplash, 220);
    }
  }, 150);
})();
</script>
"""


@app.middleware("http")
async def _brand_web_html(request, call_next):
    response = await call_next(request)
    ctype = (response.headers.get("content-type") or "").lower()
    if request.method == "GET" and request.url.path in ("/", "/index.html") and "text/html" in ctype:
        body = b"".join([chunk async for chunk in response.body_iterator])
        html = body.decode("utf-8", errors="replace")
        html = re.sub(r"<title>.*?</title>", "<title>Maze® — Nyumba Yangu</title>", html, flags=re.IGNORECASE | re.DOTALL)
        if "apple-touch-icon" not in html:
            html = html.replace(
                "</head>",
                '<link rel="icon" type="image/png" href="/favicon.png" />'
                '<link rel="apple-touch-icon" href="/icons/apple-touch-icon-192.png" /></head>',
                1,
            )
        if 'id="maze-splash"' not in html and "<body>" in html:
            html = html.replace("<body>", "<body>" + _SPLASH_OVERLAY, 1)
        headers = {k: v for k, v in response.headers.items() if k.lower() != "content-length"}
        return Response(content=html, status_code=response.status_code, media_type="text/html", headers=headers)
    return response


# These must come before Flet's catch-all route.
app.router.routes.insert(0, APIRoute("/manifest.json", manifest, methods=["GET"]))
app.router.routes.insert(1, APIRoute("/icons/{name}", icon, methods=["GET"]))
app.router.routes.insert(2, APIRoute("/favicon.png", root_favicon, methods=["GET"]))
app.router.routes.insert(3, APIRoute("/icon.png", root_icon, methods=["GET"]))
app.router.routes.insert(4, APIRoute("/splash.png", root_splash, methods=["GET"]))
app.router.routes.insert(5, APIRoute("/splash_android.png", root_splash_android, methods=["GET"]))

# Addresses for the Android and Windows apps (see sync_api.py).
for position, route in enumerate(sync_api.routes(), start=6):
    app.router.routes.insert(position, route)
