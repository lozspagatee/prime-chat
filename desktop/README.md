# Prime Chat desktop (Windows)

The Prime Chat web app in its own window, with a tray icon.

- **Closing the window keeps it running in the tray**, connected to Telegram, so messages keep
  arriving and decrypting. Quit from the tray icon's menu.
- **Notifications** for new messages (Settings → Notifications: sender and text, sender only, or off).
  The tray icon gets a red dot when something is unread.
- **Start with Windows** from the tray icon's menu (starts hidden in the tray).
- **Your data is stored in a file in the app's data folder, encrypted with your Windows account**
  (DPAPI), instead of browser storage.

## Get it

- **Zip (no installer):** unzip anywhere and run `Prime Chat.exe`.
- **Installer / portable .exe:** in the GitHub repository, open **Actions → Build desktop app →
  Run workflow**. When it finishes, download `PrimeChat-Windows` from the run's page.

The app isn't code-signed, so Windows SmartScreen may say "Windows protected your PC". Press
**More info → Run anyway**.

## Build it yourself

```
cd desktop
npm ci
npm start          # run it
npm run build      # Windows installer + portable exe (needs Windows, or Wine on Linux/macOS)
```

`npm run sync` copies the web app from the folder above into `desktop/web`, which is what gets packaged.
