"""
Screens for the Android and Windows apps.
Uses non-blocking asynchronous background sync, virtualized ListView for 500+ products,
WhatsApp-style horizontal conversation bar, and Apple iMessage/Calendar bubble styling.
"""

import asyncio
import hashlib
import json
import logging
import time
from datetime import datetime

import flet as ft

import device_store as D
from household_app import (
    APPLE_BLUE,
    APPLE_RED,
    BLUE_TEXT,
    BRAND_RED,
    MIN_PASSWORD_LEN,
    HouseholdApp,
    fmt_date,
    fmt_money,
    fmt_qty,
)
from sync_core import COPYRIGHT_NOTICE, DEFAULT_TERMS_OF_SERVICE, MARKET_MAX_ENTRIES, default_policies
from sync_core import SEP

SYNC_EVERY = 1800
SYNC_SOON = 2
RETRY_AFTER_ERROR = 30

log = logging.getLogger("household.device")

KIND_NAMES = {
    "purchases": "Purchase",
    "shopping_items": "Shopping list item",
    "trips": "Shopping trip",
    "products": "Product",
    "habits": "Habit",
    "habit_day": "Habit tick",
    "month_field": "Month note",
}


def describe(kind: str, record) -> str:
    if record is None:
        return "Deleted"
    if not isinstance(record, dict):
        return "Ticked" if record is True else str(record)
    if kind == "purchases":
        parts = [record.get("product", "Purchase"), f"bought {fmt_date(record.get('bought', ''))}"]
        qty, price = record.get("qty") or 0, record.get("unit_price") or 0
        unit = record.get("unit") or ""
        if qty and price:
            q_lbl = f"{fmt_qty(qty)} {unit}".strip() if unit and unit != "unit(s)" else fmt_qty(qty)
            parts.append(f"{q_lbl} × {fmt_money(price)}")
        if record.get("depleted"):
            parts.append(f"depleted {fmt_date(record['depleted'])}")
        parts += [x for x in (record.get("store"), record.get("note")) if x]
        return " · ".join(parts)
    if kind == "shopping_items":
        unit = record.get("unit") or ""
        u_txt = f" {unit}" if unit and unit != "unit(s)" else ""
        parts = [f"{record.get('product', '')} ×{fmt_qty(record.get('qty') or 0)}{u_txt}"]
        if record.get("est_price"):
            parts.append(f"est. {fmt_money(record['est_price'])} each")
        if record.get("picked"):
            parts.append("in the cart")
        return " · ".join(parts)
    if kind == "trips":
        return " · ".join([record.get("title", "Trip"), fmt_date(record.get("date", "")),
                           "done" if record.get("done") else "planned"] + ([record["notes"]] if record.get("notes") else []))
    if kind == "products":
        return " · ".join(x for x in (record.get("name"), record.get("category"), record.get("cadence")) if x)
    return json.dumps(record, ensure_ascii=False)


def title_of(conflict: dict) -> str:
    kind, key = conflict["kind"], conflict["key"]
    record = conflict.get("mine") or conflict.get("theirs")
    if kind == "habit_day":
        month, habit, day = (key.split(SEP) + ["", "", ""])[:3]
        return f"Habit tick: {habit}, {month}-{int(day):02d}" if day.isdigit() else f"Habit tick: {habit}"
    if isinstance(record, dict):
        name = record.get("product") or record.get("title") or record.get("name")
        if name:
            return f"{KIND_NAMES.get(kind, kind)}: {name}"
    return f"{KIND_NAMES.get(kind, kind)}: {key.replace(SEP, ' / ')}"


def ago(iso: str | None) -> str:
    try:
        seconds = (datetime.now() - datetime.fromisoformat(iso)).total_seconds()
    except (TypeError, ValueError):
        return "never"
    if seconds < 60:
        return "just now"
    if seconds < 3600:
        return f"{int(seconds // 60)} min ago"
    if seconds < 86400:
        return f"{int(seconds // 3600)} h ago"
    return datetime.fromisoformat(iso).strftime("%d %b %Y")


def _fingerprint(data: dict) -> str:
    return hashlib.sha1(json.dumps(data, sort_keys=True, default=str).encode("utf-8")).hexdigest()


def _short_time(iso: str | None) -> str:
    if not iso:
        return ""
    return iso[11:16] if len(iso) >= 16 else iso


def _initials(name: str) -> str:
    parts = [p for p in (name or "?").split() if p]
    return "".join(p[0].upper() for p in parts[:2]) or "?"


class DeviceApp(HouseholdApp):
    def __init__(self, page: ft.Page):
        super().__init__(page)
        self.device: D.DeviceStore = self.store
        self.sync_busy = False
        self.sync_wanted_at: float | None = None
        self.sync_note = ""
        self.expired = False
        self.offline = False
        self.loop_started = False
        self.status_bar = None
        self._prefill = ""
        self._creds = ("", "")
        try:
            page.on_close = lambda _: setattr(self, "closed", True)
        except Exception:
            pass

    # ==================================================================
    # START / SIGN IN / SIGN UP / EMAIL VERIFICATION
    # ==================================================================
    async def start(self):
        self.prefs = None
        name = self.device.remembered_user()
        if name:
            self._enter_app(name)
            self._sync_soon(0)
        else:
            self._show_login()

    def _show_login(self):
        self.user = None
        self.login_user = ft.TextField(label="Username", value=self._prefill, autofocus=not self._prefill, border_radius=8)
        self.login_pass = ft.TextField(
            label="Password", password=True, can_reveal_password=True, border_radius=8,
            autofocus=bool(self._prefill), on_submit=self._do_login,
        )
        self.keep_signed_in = ft.Checkbox(label="Keep me signed in on this device", value=True)
        links = ft.Row(
            alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
            wrap=True,
            controls=[
                ft.TextButton("Forgot password?", on_click=lambda _: self._show_forgot_start()),
                ft.TextButton("Create an account", on_click=lambda _: self._show_signup()),
            ],
        )
        note = ft.Text(
            "Sign in once online to enable seamless offline access and household synchronization across your devices.",
            size=11, color=ft.Colors.OUTLINE,
        )
        self._auth_screen(
            "Household Inventory & Expense Ledger",
            "Track daily household purchases, pantry depletion, shopping trips, and community market prices in one structured workspace.",
            [self.login_user, self.login_pass],
            "Sign in",
            self._do_login,
            extra=ft.Column([self.keep_signed_in, links, note], spacing=4),
            benefits=[
                ("Structured Monthly Ledger", "Monitor household expenditure, restock cycles, and PDF statements."),
                ("Smart Shopping Planner", "Organize shopping trips and restock reminders before staples run out."),
                ("Private Household Access", "Dedicated account records isolated per user across devices."),
            ],
        )

    def _show_forgot_start(self):
        self.forgot_ident = ft.TextField(
            label="Username or verified email", autofocus=True, border_radius=8, on_submit=self._do_forgot_start
        )
        self._auth_screen(
            "Reset your password",
            "Enter your username or verified email address and we will send a 6-digit recovery code.",
            [self.forgot_ident],
            "Send reset code",
            self._do_forgot_start,
            extra=ft.TextButton("Back to sign in", on_click=lambda _: self._show_login()),
        )

    async def _do_forgot_start(self, _e):
        ident = (self.forgot_ident.value or "").strip()
        if not ident:
            self.auth_error.color = BRAND_RED
            self.auth_error.value = "Enter your username or verified email"
            self.page.update()
            return
        self.auth_error.color = ft.Colors.OUTLINE
        self.auth_error.value = "Sending recovery code…"
        self.page.update()
        try:
            info = await asyncio.to_thread(self.device.start_password_reset, ident)
        except D.DeviceError as exc:
            self.auth_error.color = BRAND_RED
            self.auth_error.value = str(exc)
            self.page.update()
            return
        self._show_forgot_confirm(ident, masked_email=info.get("email"))

    def _show_forgot_confirm(self, identifier: str, masked_email: str | None = None):
        self._reset_ident = identifier
        self.forgot_code = ft.TextField(
            label="6-digit recovery code", autofocus=True, border_radius=8, max_length=6,
            keyboard_type=ft.KeyboardType.NUMBER,
        )
        self.forgot_pass = ft.TextField(
            label=f"New password (min {MIN_PASSWORD_LEN} characters)", password=True, can_reveal_password=True, border_radius=8
        )
        self.forgot_pass2 = ft.TextField(
            label="Repeat new password", password=True, can_reveal_password=True, border_radius=8,
            on_submit=self._do_forgot_confirm,
        )
        sent_to = masked_email or "your verified email"
        self._auth_screen(
            "Enter recovery code",
            f"Enter the 6-digit code sent to {sent_to} and choose a new password.",
            [self.forgot_code, self.forgot_pass, self.forgot_pass2],
            "Update password",
            self._do_forgot_confirm,
            extra=ft.Column([
                ft.TextButton("Request a new code", on_click=lambda _: self._show_forgot_start()),
                ft.TextButton("Back to sign in", on_click=lambda _: self._show_login()),
            ], spacing=4),
        )

    async def _do_forgot_confirm(self, _e):
        pwd = self.forgot_pass.value or ""
        if pwd != (self.forgot_pass2.value or ""):
            self.auth_error.color = BRAND_RED
            self.auth_error.value = "Passwords do not match"
            self.page.update()
            return
        self.auth_error.color = ft.Colors.OUTLINE
        self.auth_error.value = "Updating password…"
        self.page.update()
        try:
            res = await asyncio.to_thread(
                self.device.confirm_password_reset, self._reset_ident, self.forgot_code.value or "", pwd
            )
        except D.DeviceError as exc:
            self.auth_error.color = BRAND_RED
            self.auth_error.value = str(exc)
            self.page.update()
            return
        self._prefill = res.get("username") or ""
        self._show_login()
        self._notify("Password updated. Please sign in with your new password.")

    async def _do_login(self, _e):
        username, password = (self.login_user.value or "").strip(), self.login_pass.value or ""
        self.auth_error.color = ft.Colors.OUTLINE
        self.auth_error.value = "Signing in…"
        self.page.update()
        try:
            result = await asyncio.to_thread(self.device.sign_in, username, password, bool(self.keep_signed_in.value))
        except D.UnverifiedError as exc:
            self._show_verify(username, password, note=str(exc))
            return
        except D.EmailRequiredError:
            self._show_set_email(username, password)
            return
        except D.DeviceError as exc:
            self.auth_error.color = BRAND_RED
            self.auth_error.value = str(exc)
            self.login_pass.value = ""
            self.page.update()
            return
        self.expired, self.offline, self._prefill = False, result["offline"], ""
        self._enter_app(result["username"])
        if result["offline"]:
            self._notify("No connection. Opened the copy saved on this device.")

    def _show_signup(self):
        self.signup_user = ft.TextField(label="Choose a username", autofocus=True, border_radius=8)
        self.signup_email = ft.TextField(label="Email address", border_radius=8, keyboard_type=ft.KeyboardType.EMAIL)
        self.signup_pass = ft.TextField(
            label=f"Password (min {MIN_PASSWORD_LEN} characters)", password=True, can_reveal_password=True, border_radius=8
        )
        self.signup_pass2 = ft.TextField(
            label="Repeat password", password=True, can_reveal_password=True, border_radius=8, on_submit=self._do_signup
        )
        consent = self._legal_consent_row("signup_agree")
        self._auth_screen(
            "Create an account",
            "We will email you a 6-digit code to verify your address.",
            [self.signup_user, self.signup_email, self.signup_pass, self.signup_pass2, consent],
            "Send code",
            self._do_signup,
            extra=ft.TextButton("Back to sign in", on_click=lambda _: self._show_login()),
        )

    async def _do_signup(self, _e):
        if not bool(self.signup_agree.value):
            self.auth_error.color = BRAND_RED
            self.auth_error.value = "Please accept the Terms of Service and Privacy Policy"
            self.page.update()
            return
        username = (self.signup_user.value or "").strip()
        email = (self.signup_email.value or "").strip()
        password = self.signup_pass.value or ""
        if password != (self.signup_pass2.value or ""):
            self.auth_error.color = BRAND_RED
            self.auth_error.value = "Passwords do not match"
            self.page.update()
            return
        self.auth_error.color = ft.Colors.OUTLINE
        self.auth_error.value = "Creating account…"
        self.page.update()
        try:
            info = await asyncio.to_thread(self.device.start_signup, username, email, password, True)
        except D.MailFailedError as exc:
            self._show_verify(username, password, note=str(exc))
            return
        except D.DeviceError as exc:
            self.auth_error.color = BRAND_RED
            self.auth_error.value = str(exc)
            self.page.update()
            return
        self._show_verify(username, password, masked_email=info.get("email"))

    def _show_set_email(self, username: str, password: str):
        self._creds = (username, password)
        self.setemail_field = ft.TextField(
            label="Email address", autofocus=True, border_radius=8,
            keyboard_type=ft.KeyboardType.EMAIL, on_submit=self._do_set_email,
        )
        self._auth_screen(
            "Add your email",
            "Verify an email address to keep your account safe. You only do this once.",
            [self.setemail_field],
            "Send code",
            self._do_set_email,
            extra=ft.TextButton("Back to sign in", on_click=lambda _: self._show_login()),
        )

    async def _do_set_email(self, _e):
        username, password = self._creds
        self.auth_error.color = ft.Colors.OUTLINE
        self.auth_error.value = "Sending code…"
        self.page.update()
        try:
            info = await asyncio.to_thread(self.device.set_email, username, password, self.setemail_field.value or "")
        except D.MailFailedError as exc:
            self._show_verify(username, password, note=str(exc))
            return
        except D.DeviceError as exc:
            self.auth_error.color = BRAND_RED
            self.auth_error.value = str(exc)
            self.page.update()
            return
        self._show_verify(username, password, masked_email=info.get("email"))

    def _show_verify(self, username: str, password: str, masked_email: str | None = None, note: str = ""):
        self._creds = (username, password)
        self.verify_code = ft.TextField(
            label="6-digit code", autofocus=True, border_radius=8, max_length=6,
            keyboard_type=ft.KeyboardType.NUMBER, on_submit=self._do_verify,
        )
        self.keep_signed_in = ft.Checkbox(label="Keep me signed in on this device", value=True)
        sent_to = masked_email or "your email"
        self._auth_screen(
            "Verify your email",
            f"Enter the code we sent to {sent_to}. It expires in 15 minutes.",
            [self.verify_code],
            "Verify",
            self._do_verify,
            extra=ft.Column([
                self.keep_signed_in,
                ft.TextButton("Send a new code", on_click=self._do_resend),
                ft.TextButton("Back to sign in", on_click=lambda _: self._show_login()),
            ], spacing=4),
        )
        if note:
            self.auth_error.value = note
            self.page.update()

    async def _do_verify(self, _e):
        username, password = self._creds
        self.auth_error.color = ft.Colors.OUTLINE
        self.auth_error.value = "Verifying…"
        self.page.update()
        try:
            result = await asyncio.to_thread(
                self.device.verify_email, username, password, self.verify_code.value or "", bool(self.keep_signed_in.value)
            )
        except D.DeviceError as exc:
            self.auth_error.color = BRAND_RED
            self.auth_error.value = str(exc)
            self.page.update()
            return
        self.expired, self.offline, self._prefill = False, False, ""
        self._enter_app(result["username"])

    async def _do_resend(self, _e):
        username, password = self._creds
        try:
            await asyncio.to_thread(self.device.resend_code, username, password)
            self.auth_error.color = ft.Colors.GREEN_700
            self.auth_error.value = "A new code is on its way."
        except D.DeviceError as exc:
            self.auth_error.color = BRAND_RED
            self.auth_error.value = str(exc)
        self.page.update()

    async def _sign_out(self, _e=None):
        user = self.user
        if user:
            await asyncio.to_thread(self.device.sign_out, user)
            self._prefill = user
        self.user = None
        self._show_login()

    # ==================================================================
    # MAIN SCREEN + NON-BLOCKING SYNC STATUS BAR
    # ==================================================================
    def _enter_app(self, username: str):
        cached = self.device.cached_market(username)
        self.market_rev = cached.get("rev")
        self.market_prices = cached.get("prices", [])
        self.market_ads = cached.get("ads", [])
        super()._enter_app(username)
        if not self.loop_started:
            self.loop_started = True
            self.page.run_task(self._device_sync_loop)
        self._update_status()

    def _load_market_data(self, force: bool = False):
        if not self.user:
            return
        self.page.run_task(self._fetch_market_async, force)

    async def _fetch_market_async(self, force: bool = False):
        user = self.user
        if not user or not self.device.has_session(user):
            return
        try:
            m = await asyncio.to_thread(self.device.fetch_market, user, force)
            if self.user != user:
                return
            self.market_rev = m.get("rev")
            self.market_prices = m.get("prices", [])
            self.market_ads = m.get("ads", [])
            self._refresh_prices()
            self._refresh_ad_slots()
            self.page.update()
        except D.DeviceError as exc:
            if force:
                self._notify(str(exc), is_error=True)

    def _share_market_entry(self, payload: dict):
        if not self.user:
            return
        self.page.run_task(self._share_market_async, payload)

    async def _share_market_async(self, payload: dict):
        try:
            entry = await asyncio.to_thread(self.device.share_market_price, self.user, payload)
            self.market_prices.insert(0, entry)
            self.market_prices = self.market_prices[:MARKET_MAX_ENTRIES]
            self._refresh_prices()
            self.page.update()
            self._notify("Shared price with the community")
        except D.DeviceError as exc:
            self._notify(str(exc), is_error=True)

    def _delete_market_entry(self, entry: dict, reason: str = ""):
        if not self.user:
            return
        self.page.run_task(self._delete_market_async, entry, reason)

    async def _delete_market_async(self, entry: dict, reason: str = ""):
        try:
            res = await asyncio.to_thread(self.device.delete_market_price, self.user, entry["id"], reason)
            self.market_prices = [e for e in self.market_prices if e.get("id") != entry["id"]]
            if res.get("rev") is not None:
                self.market_rev = res.get("rev")
            self._refresh_prices()
            self.page.update()
            self._notify("Market price removed")
        except D.DeviceError as exc:
            self._notify(str(exc), is_error=True)

    def _open_ads_manager_dialog(self):
        if not self.device.is_admin(self.user):
            return
        editing_id = {"id": None}
        title_in = ft.TextField(label="Title", border_radius=8, dense=True)
        desc_in = ft.TextField(label="Description (1-2 sentences)", multiline=True, min_lines=2, max_lines=3, border_radius=8, dense=True)
        sponsor_in = ft.TextField(label="Sponsor / Store Name", border_radius=8, dense=True)
        link_in = ft.TextField(label="Link URL (optional https://... or https://wa.me/...)", border_radius=8, dense=True)
        img_in = ft.TextField(label="Image URL (optional .png/.jpg/.webp)", border_radius=8, dense=True)
        active_sw = ft.Switch(label="Active", value=True)
        err_txt = ft.Text("", size=12, color=BRAND_RED)
        ads_col = ft.Column(spacing=8, scroll=ft.ScrollMode.AUTO, height=210)
        publish_btn = ft.FilledButton("Publish Ad", icon=ft.Icons.PUBLISH)

        def reset_form():
            editing_id["id"] = None
            title_in.value = desc_in.value = sponsor_in.value = link_in.value = img_in.value = ""
            active_sw.value = True
            err_txt.value = ""
            publish_btn.text = "Publish Ad"

        def load_into_form(ad: dict):
            editing_id["id"] = ad["id"]
            title_in.value = ad.get("title", "")
            desc_in.value = ad.get("description", "")
            sponsor_in.value = ad.get("sponsor", "")
            link_in.value = ad.get("link_url", "")
            img_in.value = ad.get("image_url", "")
            active_sw.value = bool(ad.get("active", True))
            err_txt.value = ""
            publish_btn.text = "Save Ad"
            self.page.update()

        def render_list(ads: list[dict]):
            ads_col.controls.clear()
            if not ads:
                ads_col.controls.append(ft.Text("No ads yet. Publish one above.", size=12, color=ft.Colors.OUTLINE))
                return
            for ad in ads:
                is_active = bool(ad.get("active", True))
                ads_col.controls.append(ft.Container(
                    padding=10, border_radius=12, bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT),
                    content=ft.Row(alignment=ft.MainAxisAlignment.SPACE_BETWEEN, controls=[
                        ft.Column(spacing=2, expand=True, controls=[
                            ft.Text(f"{ad.get('title')} ({'Active' if is_active else 'Paused'})", size=13, weight=ft.FontWeight.BOLD),
                            ft.Text(f"{ad.get('sponsor')} · {ad.get('description')}",
                                    size=11, color=ft.Colors.OUTLINE, max_lines=2, overflow=ft.TextOverflow.ELLIPSIS),
                        ]),
                        ft.Row(spacing=0, controls=[
                            ft.IconButton(icon=ft.Icons.EDIT_OUTLINED, icon_size=18, tooltip="Edit",
                                          on_click=lambda _, a=ad: load_into_form(a)),
                            ft.IconButton(
                                icon=ft.Icons.PAUSE_CIRCLE_OUTLINE if is_active else ft.Icons.PLAY_CIRCLE_OUTLINE,
                                icon_size=18, tooltip="Pause" if is_active else "Resume",
                                on_click=lambda _, aid=ad["id"]: self.page.run_task(do_toggle, aid),
                            ),
                            ft.IconButton(icon=ft.Icons.DELETE_OUTLINE, icon_size=18, tooltip="Delete",
                                          on_click=lambda _, aid=ad["id"]: self.page.run_task(do_delete, aid)),
                        ]),
                    ]),
                ))

        def sync_local(ads: list[dict], rev: int):
            self.market_ads = [a for a in ads if a.get("active")]
            self.market_rev = rev
            self._refresh_ad_slots()

        async def load_initial():
            try:
                ads = await asyncio.to_thread(self.device.admin_list_ads, self.user)
            except D.DeviceError as exc:
                err_txt.value = str(exc)
                ads = []
            render_list(ads)
            self.page.update()

        async def do_save(_e):
            err_txt.value = ""
            try:
                ads, rev = await asyncio.to_thread(self.device.admin_save_ad, self.user, {
                    "id": editing_id["id"],
                    "title": title_in.value or "",
                    "description": desc_in.value or "",
                    "sponsor": sponsor_in.value or "",
                    "link_url": link_in.value or "",
                    "image_url": img_in.value or "",
                    "active": bool(active_sw.value),
                })
                reset_form()
                render_list(ads)
                sync_local(ads, rev)
                self._notify("Ad saved")
            except D.DeviceError as exc:
                err_txt.value = str(exc)
            self.page.update()

        async def do_toggle(ad_id: str):
            try:
                ads, rev = await asyncio.to_thread(self.device.admin_toggle_ad, self.user, ad_id)
                render_list(ads)
                sync_local(ads, rev)
            except D.DeviceError as exc:
                err_txt.value = str(exc)
            self.page.update()

        async def do_delete(ad_id: str):
            try:
                ads, rev = await asyncio.to_thread(self.device.admin_delete_ad, self.user, ad_id)
                if editing_id["id"] == ad_id:
                    reset_form()
                render_list(ads)
                sync_local(ads, rev)
            except D.DeviceError as exc:
                err_txt.value = str(exc)
            self.page.update()

        publish_btn.on_click = lambda e: self.page.run_task(do_save, e)
        dialog = ft.AlertDialog(
            modal=False,
            title=ft.Text("Ads Manager (Admin)", weight=ft.FontWeight.BOLD),
            content=ft.Container(
                width=self._dialog_width(480),
                content=ft.Column(
                    tight=True, spacing=8, scroll=ft.ScrollMode.AUTO,
                    height=380 if self.compact else 460,
                    horizontal_alignment=ft.CrossAxisAlignment.STRETCH,
                    controls=[
                        title_in, desc_in, sponsor_in, link_in, img_in,
                        ft.Row(
                            alignment=ft.MainAxisAlignment.SPACE_BETWEEN,
                            wrap=True,
                            controls=[
                                active_sw,
                                ft.Row(spacing=6, tight=True, controls=[
                                    ft.TextButton("Clear", on_click=lambda _: (reset_form(), self.page.update())),
                                    publish_btn,
                                ]),
                            ],
                        ),
                        err_txt,
                        ft.Divider(height=1),
                        ft.Text("Existing Ads", weight=ft.FontWeight.W_600),
                        ads_col,
                    ],
                ),
            ),
            actions=[ft.TextButton("Close", on_click=lambda _: self._close_dialog(dialog))],
        )
        self.page.show_dialog(dialog)
        self.page.run_task(load_initial)

    def _current_policies(self) -> dict:
        return self.device.policies(self.user)

    def _has_unseen_update(self) -> bool:
        return self.device.has_unseen_update(self.user)

    def _mark_update_seen(self):
        self.device.mark_update_seen(self.user)
        self._refresh_help_dots()

    def _open_edit_policies_dialog(self):
        if not self.user or not self.device.is_admin(self.user):
            return
        pol = self.device.policies(self.user)
        ver_in = ft.TextField(label="Latest Android Version (e.g. 1.0.1)", value=pol["latest_android_version"], border_radius=8, dense=True)
        url_in = ft.TextField(label="Android Download URL", value=pol["android_download_url"], border_radius=8, dense=True)
        setup_in = ft.TextField(label="Setup Guide Text", value=pol["setup_guide"], multiline=True, min_lines=4, max_lines=6, border_radius=8)
        priv_in = ft.TextField(label="Privacy Policy Text", value=pol["privacy_policy"], multiline=True, min_lines=4, max_lines=6, border_radius=8)
        terms_in = ft.TextField(label="Terms of Service Text", value=pol.get("terms_of_service", DEFAULT_TERMS_OF_SERVICE), multiline=True, min_lines=4, max_lines=6, border_radius=8)
        ad_in = ft.TextField(label="Advertising Policy Text", value=pol["ad_policy"], multiline=True, min_lines=3, max_lines=5, border_radius=8)
        err_txt = ft.Text("", size=12, color=BRAND_RED)

        def reset_defaults(_e):
            d = default_policies()
            ver_in.value = d["latest_android_version"]
            url_in.value = d["android_download_url"]
            setup_in.value = d["setup_guide"]
            priv_in.value = d["privacy_policy"]
            terms_in.value = d["terms_of_service"]
            ad_in.value = d["ad_policy"]
            err_txt.value = ""
            self.page.update()

        async def load_latest():
            try:
                fresh = await asyncio.to_thread(self.device.admin_get_policies, self.user)
                ver_in.value = fresh.get("latest_android_version", ver_in.value)
                url_in.value = fresh.get("android_download_url", url_in.value)
                setup_in.value = fresh.get("setup_guide", setup_in.value)
                priv_in.value = fresh.get("privacy_policy", priv_in.value)
                terms_in.value = fresh.get("terms_of_service", terms_in.value)
                ad_in.value = fresh.get("ad_policy", ad_in.value)
                self.page.update()
            except D.DeviceError:
                pass

        async def do_save(_e):
            err_txt.value = ""
            try:
                await asyncio.to_thread(self.device.admin_save_policies, self.user, {
                    "latest_android_version": ver_in.value or "",
                    "android_download_url": url_in.value or "",
                    "setup_guide": setup_in.value or "",
                    "privacy_policy": priv_in.value or "",
                    "terms_of_service": terms_in.value or "",
                    "ad_policy": ad_in.value or "",
                })
                dialog.open = False
                self._refresh_help_dots()
                self._notify("Help, policies & release settings saved")
            except D.DeviceError as exc:
                err_txt.value = str(exc)
                self.page.update()

        dialog = ft.AlertDialog(
            modal=True,
            shape=ft.RoundedRectangleBorder(radius=20),
            title=ft.Text("Edit Help, Policies & App Release", weight=ft.FontWeight.BOLD),
            content=ft.Container(
                width=self._dialog_width(520),
                content=ft.Column(
                    tight=True, spacing=8, scroll=ft.ScrollMode.AUTO, height=440,
                    horizontal_alignment=ft.CrossAxisAlignment.STRETCH,
                    controls=[ver_in, url_in, setup_in, priv_in, terms_in, ad_in, err_txt],
                ),
            ),
            actions=[
                ft.TextButton("Reset Defaults", on_click=reset_defaults),
                ft.TextButton("Cancel", on_click=lambda _: self._close_dialog(dialog)),
                ft.FilledButton("Save", on_click=lambda e: self.page.run_task(do_save, e)),
            ],
            actions_alignment=ft.MainAxisAlignment.END,
        )
        self.page.show_dialog(dialog)
        self.page.run_task(load_latest)

    def _build_main_ui(self):
        super()._build_main_ui()
        self.status_icon = ft.Icon(ft.Icons.CLOUD_DONE_OUTLINED, size=14, color=BLUE_TEXT)
        self.status_label = ft.Text(
            "", size=11, weight=ft.FontWeight.W_600, expand=True, max_lines=2, overflow=ft.TextOverflow.ELLIPSIS
        )
        self.sync_button = ft.TextButton(
            content=ft.Row(
                spacing=4,
                tight=True,
                vertical_alignment=ft.CrossAxisAlignment.CENTER,
                controls=[ft.Icon(ft.Icons.SYNC, size=14), ft.Text("Sync now", size=11, weight=ft.FontWeight.W_600)],
            ),
            height=26,
            style=ft.ButtonStyle(padding=ft.Padding.symmetric(horizontal=8, vertical=0)),
            on_click=self._sync_clicked,
        )
        self.status_bar = ft.Container(
            padding=ft.Padding.symmetric(horizontal=10, vertical=1),
            bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
            ink=True,
            on_click=self._status_clicked,
            content=ft.Row(spacing=6, vertical_alignment=ft.CrossAxisAlignment.CENTER,
                           controls=[self.status_icon, self.status_label, self.sync_button]),
        )
        self.page.controls.insert(1, self.status_bar)
        self._update_status(push=False)

    def _status(self) -> tuple:
        user = self.user
        conflicts = len(self.device.conflicts(user))
        pending = self.device.pending_count(user)
        waiting = f"{pending} change{'s' if pending != 1 else ''} waiting to sync"
        if conflicts:
            return (ft.Icons.WARNING_AMBER_ROUNDED, BRAND_RED,
                    f"{conflicts} item{'s' if conflicts != 1 else ''} changed on two devices. Tap to choose which to keep.")
        if self.expired or not self.device.has_session(user):
            return (ft.Icons.LOCK_OUTLINE, BRAND_RED,
                    "Sign-in expired. Tap to sign in again. Your records are safe on this device.")
        if self.sync_busy:
            return (ft.Icons.SYNC, BLUE_TEXT, "Syncing…")
        if self.offline:
            return (ft.Icons.CLOUD_OFF_OUTLINED, ft.Colors.OUTLINE, "Offline" + (f" · {waiting}" if pending else " · nothing waiting"))
        if self.sync_note:
            return (ft.Icons.ERROR_OUTLINE, ft.Colors.ORANGE_800, f"{self.sync_note} Will try again.")
        if pending:
            return (ft.Icons.CLOUD_UPLOAD_OUTLINED, BLUE_TEXT, waiting)
        return (ft.Icons.CLOUD_DONE_OUTLINED, ft.Colors.GREEN_700, f"Synced {ago(self.device.last_synced(user))}")

    def _update_status(self, push: bool = True):
        if not self.user or self.status_bar is None:
            return
        icon, color, text = self._status()
        self.status_icon.icon, self.status_icon.color = icon, color
        self.status_label.value, self.status_label.color = text, color
        self.sync_button.disabled = self.sync_busy
        if push:
            try:
                self.page.update()
            except Exception:
                pass

    async def _status_clicked(self, _e):
        if not self.user:
            return
        if self.device.conflicts(self.user):
            self._open_conflicts_dialog()
        elif self.expired or not self.device.has_session(self.user):
            self._prefill = self.user
            self.user = None
            self._show_login()

    # ==================================================================
    # NON-BLOCKING ASYNC BACKGROUND SYNC
    # ==================================================================
    def _save_data(self):
        try:
            self.device.save(self.user, self.data)
        except (OSError, D.DeviceError) as exc:
            self._save_failed_at = time.monotonic()
            self._notify(f"Could not save on this device: {exc}", is_error=True)
            return
        self._sync_soon()
        self._update_status()

    def _on_pubsub(self, message):
        pass

    def _sync_soon(self, delay: float = SYNC_SOON):
        self.sync_wanted_at = time.monotonic() + delay

    async def _device_sync_loop(self):
        last_auto = 0.0
        while not self.closed:
            await asyncio.sleep(1)
            if not self.user or self.expired:
                continue
            now = time.monotonic()
            due = self.sync_wanted_at is not None and now >= self.sync_wanted_at
            if due or now - last_auto >= SYNC_EVERY:
                self.sync_wanted_at = None
                last_auto = now
                await self._sync_now(manual=False)
                if self.user and not self.offline and not self.expired and self.device.has_session(self.user):
                    try:
                        await asyncio.to_thread(self.device.flush_chat, self.user)
                        if await asyncio.to_thread(self.device.poll_chat_mark, self.user):
                            self._update_unread_dot()
                            self.page.update()
                    except Exception:
                        pass

    async def _sync_clicked(self, _e):
        await self._sync_now(manual=True)

    async def _sync_now(self, manual: bool = False):
        user = self.user
        if not user or self.sync_busy:
            return
        self.sync_busy, self.sync_note = True, ""
        if manual:
            self._update_status()
        before = _fingerprint(self.data)
        try:
            await asyncio.to_thread(self.device.sync, user)
            self.offline = self.expired = False
        except D.NetworkError:
            self.offline = True
        except D.SessionExpired:
            self.expired = True
        except D.SyncBusy:
            pass
        except D.DeviceError as exc:
            self.sync_note = str(exc)
            self._sync_soon(RETRY_AFTER_ERROR)
        except Exception:
            log.exception("sync failed")
            self.sync_note = "Sync failed."
            self._sync_soon(RETRY_AFTER_ERROR)
        finally:
            self.sync_busy = False
        if self.user != user:
            return
        if _fingerprint(self.data) != before:
            self._refresh_all()
        self._refresh_help_dots()
        self._update_status()
        if manual:
            self._notify(self._status()[2], is_error=bool(self.expired or self.offline))

    # ==================================================================
    # CONFLICTS DIALOG
    # ==================================================================
    def _resolve(self, conflict: dict, keep: str) -> bool:
        try:
            self.device.resolve(self.user, conflict["kind"], conflict["key"], keep)
        except D.SyncBusy:
            self._notify("A sync is running. Try again in a moment.")
            return False
        return True

    def _open_conflicts_dialog(self):
        user = self.user
        if not self.device.conflicts(user):
            self._notify("Nothing to choose. Everything agrees.")
            self._update_status()
            return
        column = ft.Column(spacing=10, tight=True, scroll=ft.ScrollMode.AUTO, height=360 if not self.compact else 420)

        def finished():
            self._sync_soon(1)
            self._refresh_all()
            self._update_status()

        def choose(conflict, keep):
            if self._resolve(conflict, keep):
                render()

        def choose_all(keep):
            for conflict in self.device.conflicts(user):
                if not self._resolve(conflict, keep):
                    break
            render()

        def render():
            column.controls.clear()
            remaining = self.device.conflicts(user)
            if not remaining:
                dialog.open = False
                self.page.update()
                finished()
                self._notify("Done. Your choices will sync now.")
                return
            for c in remaining:
                column.controls.append(ft.Container(
                    padding=10, border_radius=14, bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT),
                    content=ft.Column(spacing=4, controls=[
                        ft.Text(title_of(c), weight=ft.FontWeight.BOLD, size=13),
                        ft.Text("On this device", size=11, color=BLUE_TEXT, weight=ft.FontWeight.W_600),
                        ft.Text(describe(c["kind"], c.get("mine")), size=12),
                        ft.Text("On your other device", size=11, color=BRAND_RED, weight=ft.FontWeight.W_600),
                        ft.Text(describe(c["kind"], c.get("theirs")), size=12),
                        ft.Row(wrap=True, spacing=6, controls=[
                            ft.FilledButton("Keep this device's", on_click=lambda _, cc=c: choose(cc, "mine")),
                            ft.OutlinedButton("Keep the other", on_click=lambda _, cc=c: choose(cc, "theirs")),
                        ]),
                    ]),
                ))
            self.page.update()

        dialog = ft.AlertDialog(
            modal=True,
            title=ft.Text("Choose which to keep", weight=ft.FontWeight.BOLD),
            content=ft.Container(width=self._dialog_width(520), content=column),
            actions=[
                ft.TextButton("Keep all of this device's", on_click=lambda _: choose_all("mine")),
                ft.TextButton("Keep all of the other's", on_click=lambda _: choose_all("theirs")),
                ft.TextButton("Close", on_click=lambda _: (self._close_dialog(dialog), self._update_status())),
            ],
            actions_alignment=ft.MainAxisAlignment.END,
        )
        render()
        self.page.show_dialog(dialog)

    # ==================================================================
    # WHATSAPP HORIZONTAL CHAT BAR + APPLE iMESSAGE BUBBLES
    # ==================================================================
    def _open_messages_dialog(self):
        user = self.user
        is_admin = self.device.is_admin(user)
        state = {"thread": None if is_admin else "_self", "name": "Admin"}
        threads_bar = ft.Row(scroll=ft.ScrollMode.AUTO, spacing=8, visible=is_admin)
        body_col = ft.Column(spacing=8, scroll=ft.ScrollMode.AUTO, height=320 if not self.compact else 350)
        msg_input = ft.TextField(label="Write a message...", expand=True, dense=True, border_radius=18)
        send_btn = ft.IconButton(icon=ft.Icons.SEND_ROUNDED, icon_color=APPLE_BLUE, tooltip="Send")
        composer = ft.Row(spacing=6, visible=True, controls=[msg_input, send_btn])
        title_txt = ft.Text("Messages" if is_admin else "Chat with Admin", weight=ft.FontWeight.BOLD)
        note_txt = ft.Text("", size=11, color=ft.Colors.OUTLINE)

        def tick_icon(m: dict) -> ft.Control:
            if m.get("queued"):
                return ft.Icon(ft.Icons.ACCESS_TIME, size=12, color="#D6E9FF", tooltip="Queued offline")
            if m.get("read"):
                return ft.Icon(ft.Icons.DONE_ALL, size=13, color=ft.Colors.WHITE, tooltip="Read")
            if m.get("delivered"):
                return ft.Icon(ft.Icons.DONE_ALL, size=13, color="#D6E9FF", tooltip="Delivered")
            return ft.Icon(ft.Icons.DONE, size=13, color="#D6E9FF", tooltip="Sent")

        def render_threads_bar(rows: list[dict]):
            threads_bar.controls.clear()
            if not is_admin:
                return
            if not rows:
                threads_bar.controls.append(ft.Text("No client accounts yet.", size=12, color=ft.Colors.OUTLINE))
                composer.visible = False
                return
            if not state["thread"] or not any(r["uid"] == state["thread"] for r in rows):
                state["thread"] = rows[0]["uid"]
                state["name"] = rows[0]["username"]
            composer.visible = bool(state["thread"])
            title_txt.value = f"Chat · {state['name']}"
            for r in rows:
                selected = r["uid"] == state["thread"]
                unread = int(r.get("unread") or 0)
                avatar = ft.Stack(controls=[
                    ft.CircleAvatar(
                        radius=18,
                        bgcolor=APPLE_BLUE if selected else ft.Colors.SURFACE_CONTAINER_HIGHEST,
                        color=ft.Colors.WHITE if selected else ft.Colors.ON_SURFACE,
                        content=ft.Text(_initials(r["username"]), size=12, weight=ft.FontWeight.BOLD),
                    ),
                    ft.Container(
                        visible=unread > 0,
                        right=0, top=0, width=10, height=10, border_radius=5,
                        bgcolor=APPLE_RED, border=ft.Border.all(1.5, ft.Colors.SURFACE),
                    ),
                ])
                threads_bar.controls.append(ft.Container(
                    padding=ft.Padding.symmetric(horizontal=10, vertical=6),
                    border_radius=16,
                    bgcolor=ft.Colors.PRIMARY_CONTAINER if selected else ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(1.5 if selected else 1, APPLE_BLUE if selected else ft.Colors.OUTLINE_VARIANT),
                    ink=True,
                    on_click=lambda _, uid=r["uid"], name=r["username"]: self.page.run_task(select_thread, uid, name),
                    content=ft.Row(spacing=6, tight=True, controls=[
                        avatar,
                        ft.Column(spacing=0, tight=True, controls=[
                            ft.Text(r["username"], size=12, weight=ft.FontWeight.BOLD if selected else ft.FontWeight.W_500),
                            ft.Text(f"{unread} unread" if unread else "Active",
                                    size=10, color=APPLE_RED if unread else ft.Colors.OUTLINE),
                        ]),
                    ]),
                ))

        def render_bubbles(msgs: list[dict]):
            my_side = "admin" if is_admin else "user"
            is_dark = self.page.theme_mode == ft.ThemeMode.DARK
            body_col.controls.clear()
            if not msgs:
                body_col.controls.append(ft.Text("No messages yet. Say hello!", color=ft.Colors.OUTLINE, size=12))
            for m in msgs:
                if m.get("from") == "system":
                    body_col.controls.append(ft.Row(alignment=ft.MainAxisAlignment.CENTER, controls=[
                        ft.Container(
                            padding=ft.Padding.symmetric(horizontal=10, vertical=4),
                            border_radius=12, bgcolor=ft.Colors.SURFACE_CONTAINER_HIGHEST,
                            content=ft.Text(m.get("body", ""), size=11, color=ft.Colors.OUTLINE),
                        )
                    ]))
                    continue
                mine = m.get("from") == my_side
                bubble_bg = APPLE_BLUE if mine else ("#2C2C2E" if is_dark else "#E9E9EB")
                txt_color = ft.Colors.WHITE if (mine or is_dark) else "#1C1C1E"
                ts_color = "#D6E9FF" if mine else ft.Colors.OUTLINE
                radius = (
                    ft.BorderRadius.only(top_left=18, top_right=18, bottom_left=18, bottom_right=4)
                    if mine else
                    ft.BorderRadius.only(top_left=18, top_right=18, bottom_left=4, bottom_right=18)
                )
                meta = [ft.Text(_short_time(m.get("received") or m.get("created")), size=10, color=ts_color)]
                if mine:
                    meta.append(tick_icon(m))
                bubble = ft.Container(
                    padding=ft.Padding.symmetric(horizontal=12, vertical=8),
                    border_radius=radius,
                    bgcolor=bubble_bg,
                    content=ft.Column(spacing=3, tight=True, controls=[
                        ft.Text(m.get("body", ""), size=13, color=txt_color),
                        ft.Row(spacing=4, tight=True, alignment=ft.MainAxisAlignment.END, controls=meta),
                    ]),
                )
                body_col.controls.append(ft.Row(
                    alignment=ft.MainAxisAlignment.END if mine else ft.MainAxisAlignment.START,
                    controls=[ft.Container(width=270 if not self.compact else 220, content=bubble)],
                ))
            self.page.update()

        async def load_admin_chat():
            note_txt.value = "Loading conversations..."
            self.page.update()
            try:
                rows = await asyncio.to_thread(self.device.fetch_threads, user)
                note_txt.value = ""
            except D.NetworkError:
                rows = self.device.cached_threads(user)
                note_txt.value = "Offline - showing saved conversations"
            except D.DeviceError as exc:
                rows = self.device.cached_threads(user)
                note_txt.value = str(exc)
            render_threads_bar(rows)
            self.page.update()
            if state["thread"]:
                await select_thread(state["thread"], state["name"], rows=rows)

        async def select_thread(uid: str | None, name: str, rows: list[dict] | None = None):
            state["thread"] = uid
            state["name"] = name
            if is_admin:
                render_threads_bar(rows if rows is not None else self.device.cached_threads(user))
            t_arg = uid if is_admin else None
            render_bubbles(self.device.chat_messages(user, t_arg))
            try:
                await asyncio.to_thread(self.device.fetch_thread, user, t_arg)
                await asyncio.to_thread(self.device.mark_chat_read, user, t_arg)
                msgs = await asyncio.to_thread(self.device.fetch_thread, user, t_arg)
                note_txt.value = ""
            except D.NetworkError:
                msgs = self.device.chat_messages(user, t_arg)
                note_txt.value = "Offline - messages will send when back online"
            except D.DeviceError as exc:
                msgs = self.device.chat_messages(user, t_arg)
                note_txt.value = str(exc)
            if is_admin:
                render_threads_bar(self.device.cached_threads(user))
            render_bubbles(msgs)
            self._update_unread_dot()
            self.page.update()

        async def do_send(_e=None):
            text = (msg_input.value or "").strip()
            if not text:
                return
            t_arg = state["thread"] if is_admin else None
            if is_admin and not t_arg:
                return
            self.device.queue_message(user, text, t_arg)
            msg_input.value = ""
            render_bubbles(self.device.chat_messages(user, t_arg))
            try:
                msgs = await asyncio.to_thread(self.device.fetch_thread, user, t_arg)
                note_txt.value = ""
                render_bubbles(msgs)
            except D.NetworkError:
                note_txt.value = "Saved offline - will send when connected"
                self.page.update()
            except D.DeviceError as exc:
                note_txt.value = str(exc)
                self.page.update()

        send_btn.on_click = lambda e: self.page.run_task(do_send, e)
        msg_input.on_submit = lambda e: self.page.run_task(do_send, e)

        dialog = ft.AlertDialog(
            modal=False,
            title=title_txt,
            content=ft.Container(
                width=self._dialog_width(480),
                content=ft.Column(tight=True, spacing=8, controls=[threads_bar, note_txt, body_col, composer]),
            ),
            actions=[ft.TextButton("Close", on_click=lambda _: self._close_dialog(dialog))],
        )
        self.page.show_dialog(dialog)
        if is_admin:
            self.page.run_task(load_admin_chat)
        else:
            self.page.run_task(select_thread, None, "Admin")

    # ==================================================================
    # USERNAME CHANGE & ADMIN READ-ONLY VIEWS
    # ==================================================================
    def _open_rename_dialog(self):
        name_in = ft.TextField(label="New username", value=self.user or "", autofocus=True, border_radius=8)
        err_txt = ft.Text("", size=12, color=BRAND_RED)

        async def save(_e):
            err_txt.value = ""
            try:
                new_name = await asyncio.to_thread(self.device.change_username, self.user, name_in.value or "")
            except D.DeviceError as exc:
                err_txt.value = str(exc)
                self.page.update()
                return
            self.user = new_name
            dialog.open = False
            self._build_main_ui()
            self._refresh_all()
            self._notify(f"Username changed to {new_name}")

        dialog = ft.AlertDialog(
            modal=True,
            title=ft.Text("Change username", weight=ft.FontWeight.BOLD),
            content=ft.Container(width=self._dialog_width(360), content=ft.Column(tight=True, spacing=8, controls=[
                ft.Text("Requires internet. Your data stays on this device."
                        + ("" if self.device.is_admin(self.user) else " The admin gets a note in your chat."),
                        size=12, color=ft.Colors.OUTLINE),
                name_in,
                err_txt,
            ])),
            actions=[
                ft.TextButton("Cancel", on_click=lambda _: self._close_dialog(dialog)),
                ft.FilledButton("Save", on_click=lambda e: self.page.run_task(save, e)),
            ],
        )
        self.page.show_dialog(dialog)

    def _open_admin_accounts_dialog(self):
        list_col = ft.Column(spacing=8, scroll=ft.ScrollMode.AUTO, height=380)
        status_txt = ft.Text("Loading accounts...", size=12, color=ft.Colors.OUTLINE)

        async def inspect_account(uid: str):
            try:
                detail = await asyncio.to_thread(self.device.admin_account, self.user, uid)
            except D.DeviceError as exc:
                self._notify(str(exc), is_error=True)
                return
            s = detail["summary"]
            d = detail["data"]
            rows = [
                ft.Row(wrap=True, spacing=8, controls=[
                    ft.Text(f"Total: {fmt_money(s['total_spent'])}", weight=ft.FontWeight.BOLD),
                    ft.Text(f"This month: {fmt_money(s['month_spent'])}", color=BRAND_RED, weight=ft.FontWeight.BOLD),
                    ft.Text(f"Purchases: {s['purchases']}"),
                    ft.Text(f"Trips: {s['trips']}"),
                ]),
                ft.FilledTonalButton(
                    "Export PDF Statement", icon=ft.Icons.PICTURE_AS_PDF,
                    on_click=lambda _, n=detail["username"], dd=d: self.page.run_task(self._export_statement_pdf, n, dd),
                ),
                ft.Divider(height=1),
                ft.Text("Purchases", weight=ft.FontWeight.W_600),
            ]
            for p in sorted(d.get("purchases", []), key=lambda x: x.get("bought", ""), reverse=True)[:50]:
                amt = (p.get("qty") or 0) * (p.get("unit_price") or 0)
                rows.append(ft.Text(f"• {p.get('bought') or '—'} · {p.get('product')} · {fmt_money(amt)}", size=12))
            if not d.get("purchases"):
                rows.append(ft.Text("No purchases logged.", size=12, color=ft.Colors.OUTLINE))
            view = ft.AlertDialog(
                modal=True,
                title=ft.Text(f"{detail['username']} (read-only)", weight=ft.FontWeight.BOLD),
                content=ft.Container(width=self._dialog_width(540), content=ft.Column(rows, spacing=6, scroll=ft.ScrollMode.AUTO, height=440)),
                actions=[ft.TextButton("Close", on_click=lambda _: self._close_dialog(view))],
            )
            self.page.show_dialog(view)

        async def load():
            try:
                accts = await asyncio.to_thread(self.device.admin_accounts, self.user)
                status_txt.value = f"{len(accts)} account(s)"
            except D.DeviceError as exc:
                status_txt.value = str(exc)
                accts = []
            list_col.controls.clear()
            for a in accts:
                tag = " (admin)" if a.get("admin") else ""
                list_col.controls.append(ft.Container(
                    padding=10, border_radius=14, bgcolor=ft.Colors.SURFACE_CONTAINER_LOW,
                    border=ft.Border.all(1, ft.Colors.OUTLINE_VARIANT), ink=True,
                    on_click=lambda _, uid=a["uid"]: self.page.run_task(inspect_account, uid),
                    content=ft.Column(spacing=2, controls=[
                        ft.Text(f"{a['username']}{tag}", weight=ft.FontWeight.BOLD, size=14),
                        ft.Text(f"{a.get('email') or 'No email'} · {a['purchases']} purchases · {fmt_money(a['total_spent'])}",
                                size=12, color=ft.Colors.OUTLINE),
                    ]),
                ))
            self.page.update()

        dialog = ft.AlertDialog(
            modal=False,
            title=ft.Text("Accounts (admin view)", weight=ft.FontWeight.BOLD),
            content=ft.Container(width=self._dialog_width(480), content=ft.Column(tight=True, spacing=8, controls=[status_txt, list_col])),
            actions=[ft.TextButton("Close", on_click=lambda _: self._close_dialog(dialog))],
        )
        self.page.show_dialog(dialog)
        self.page.run_task(load)

    # ==================================================================
    # ACCOUNT BOX
    # ==================================================================
    def _open_delete_account_dialog(self):
        user = self.user
        if not user:
            return
        pwd_in = ft.TextField(
            label="Enter your current password to confirm",
            password=True,
            can_reveal_password=True,
            border_radius=8,
            dense=True,
        )
        err_txt = ft.Text("", size=12, color=BRAND_RED)

        async def do_delete(_e):
            pwd = pwd_in.value or ""
            if not pwd:
                err_txt.value = "Enter your current password"
                self.page.update()
                return
            try:
                await asyncio.to_thread(self.device.delete_account, user, pwd)
            except D.DeviceError as exc:
                err_txt.value = str(exc)
                self.page.update()
                return
            dialog.open = False
            self.user = None
            self.data = None
            self._prefill = ""
            self._show_login()
            self._notify("Your account and cloud data have been permanently deleted.")

        dialog = ft.AlertDialog(
            modal=True,
            shape=ft.RoundedRectangleBorder(radius=20),
            title=ft.Text("Delete Account & Cloud Data", weight=ft.FontWeight.BOLD, color=APPLE_RED),
            content=ft.Container(
                width=self._dialog_width(400),
                content=ft.Column(
                    tight=True,
                    spacing=10,
                    controls=[
                        ft.Text(
                            "Requires internet. This permanently deletes your cloud account, purchases, "
                            "shopping trips, chat history, and local device copy.",
                            size=12,
                        ),
                        pwd_in,
                        err_txt,
                    ],
                ),
            ),
            actions=[
                ft.TextButton("Cancel", on_click=lambda _: self._close_dialog(dialog)),
                ft.FilledButton(
                    "Delete Permanently",
                    style=ft.ButtonStyle(bgcolor=APPLE_RED, color=ft.Colors.WHITE),
                    on_click=lambda e: self.page.run_task(do_delete, e),
                ),
            ],
            actions_alignment=ft.MainAxisAlignment.END,
        )
        self.page.show_dialog(dialog)

    def _open_account_dialog(self):
        user = self.user
        pending, conflicts = self.device.pending_count(user), len(self.device.conflicts(user))
        unread = self.device.unread_count(user, self.device.is_admin(user))

        def row(label, value):
            return ft.Row(spacing=6, controls=[ft.Text(label, size=12, color=ft.Colors.OUTLINE),
                                               ft.Text(value, size=12, weight=ft.FontWeight.W_600, expand=True)])

        def sign_out(_e):
            dialog.open = False
            self.page.update()
            message = (f"{pending} change{'s' if pending != 1 else ''} haven't synced yet. They stay on this device "
                       "and sync after you sign in again. Sign out?") if pending else "Sign out of this device?"
            self._confirm(message, lambda: self.page.run_task(self._sign_out), "Sign out")

        async def sync_now(_e):
            dialog.open = False
            self.page.update()
            await self._sync_now(manual=True)

        msg_label = f"Messages ({unread} unread)" if unread else "Messages"
        controls = [
            ft.Text(f"Signed in as {user}", weight=ft.FontWeight.BOLD),
            row("Server", self.device.server),
            row("Last synced", ago(self.device.last_synced(user))),
            row("Waiting to sync", str(pending)),
            row("To choose", str(conflicts)),
            ft.Divider(height=1),
            ft.FilledTonalButton("Sync now", icon=ft.Icons.SYNC, on_click=sync_now),
            ft.FilledTonalButton(msg_label, icon=ft.Icons.CHAT_OUTLINED,
                                 on_click=lambda _: (self._close_dialog(dialog), self._open_messages_dialog())),
            ft.OutlinedButton("Change username", icon=ft.Icons.BADGE_OUTLINED,
                              on_click=lambda _: (self._close_dialog(dialog), self._open_rename_dialog())),
        ]
        if self.device.is_admin(user):
            controls.append(ft.OutlinedButton(
                "View accounts (admin)", icon=ft.Icons.ADMIN_PANEL_SETTINGS_OUTLINED,
                on_click=lambda _: (self._close_dialog(dialog), self._open_admin_accounts_dialog()),
            ))
            controls.append(ft.OutlinedButton(
                "Ads Manager", icon=ft.Icons.CAMPAIGN_OUTLINED,
                on_click=lambda _: (self._close_dialog(dialog), self._open_ads_manager_dialog()),
            ))
            controls.append(ft.OutlinedButton(
                "Edit Help, Policies & App Release", icon=ft.Icons.POLICY_OUTLINED,
                on_click=lambda _: (self._close_dialog(dialog), self._open_edit_policies_dialog()),
            ))
        if conflicts:
            controls.append(ft.FilledButton("Choose which to keep", icon=ft.Icons.COMPARE_ARROWS,
                                            on_click=lambda _: (self._close_dialog(dialog), self._open_conflicts_dialog())))
        controls.extend([
            ft.Divider(height=1),
            ft.Row(wrap=True, spacing=6, controls=[
                ft.OutlinedButton("Privacy Policy", on_click=lambda _: (self._close_dialog(dialog), self._open_help_privacy_dialog("Privacy"))),
                ft.OutlinedButton("Terms of Service", on_click=lambda _: (self._close_dialog(dialog), self._open_help_privacy_dialog("Terms"))),
                ft.OutlinedButton("About Maze®", on_click=lambda _: (self._close_dialog(dialog), self._open_help_privacy_dialog("About"))),
            ]),
            ft.OutlinedButton(
                "Delete Account & Cloud Data",
                icon=ft.Icons.DELETE_FOREVER_OUTLINED,
                style=ft.ButtonStyle(color=APPLE_RED),
                on_click=lambda _: (self._close_dialog(dialog), self._open_delete_account_dialog()),
            ),
            ft.Text("Need to reset your password? Sign out and tap Forgot password.", size=11, color=ft.Colors.OUTLINE),
            ft.Text(COPYRIGHT_NOTICE, size=11, color=ft.Colors.OUTLINE),
        ])
        dialog = ft.AlertDialog(
            modal=False,
            title=ft.Text("Account", weight=ft.FontWeight.BOLD),
            content=ft.Container(width=self._dialog_width(380), content=ft.Column(
                tight=True, spacing=8, scroll=ft.ScrollMode.AUTO,
                horizontal_alignment=ft.CrossAxisAlignment.STRETCH, controls=controls)),
            actions=[ft.TextButton("Sign out", icon=ft.Icons.LOGOUT, on_click=sign_out),
                     ft.TextButton("Close", on_click=lambda _: self._close_dialog(dialog))],
            actions_alignment=ft.MainAxisAlignment.END,
        )
        self.page.show_dialog(dialog)
