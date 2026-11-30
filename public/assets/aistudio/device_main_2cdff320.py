"""Entry point of the Android and Windows apps."""

import os

import flet as ft

import device_app
import device_store
import household_app


def data_folder() -> str:
    # Flet gives apps a private folder that survives updates; the fallback is for running on a PC.
    return os.environ.get("FLET_APP_STORAGE_DATA") or os.path.join(os.path.expanduser("~"), "HouseholdDevice")


async def main(page: ft.Page):
    page.title = "Maze® — Home manager"
    page.window.icon = "icons/app.ico"
    page.update()
    try:
        store = device_store.DeviceStore(data_folder(), os.environ.get("HOUSEHOLD_SERVER") or device_store.DEFAULT_SERVER)
    except device_store.StateDamaged as exc:
        household_app.show_storage_error(page, exc)
        return
    household_app._STORE = store            # the shared screens pick their store up from here
    app = device_app.DeviceApp(page)
    await app.start()


if __name__ == "__main__":
    ft.run(main, assets_dir="assets")