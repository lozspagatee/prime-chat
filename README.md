# Prime Chat (unofficial Telegram client)

Prime Chat is an unofficial app that uses the Telegram API. It is not made by or affiliated with Telegram.

Encrypted one-to-one chats that travel over Telegram. Prime Chat signs in to your own
Telegram account, sends an invite into a chat you pick, and once your friend accepts in
their own Prime Chat, every message is encrypted before it reaches Telegram and decrypted
when it arrives. People using the normal Telegram app only see gibberish such as
`𒌛ᚺ😇쥑z⡌𓌏⊣ペ甶☴`.

This is a toy. It is fun and works, but it is hand-written crypto without the reviews a
real messenger gets. Don't rely on it for anything that truly needs to stay secret.

## Run it

It is a static web page, so any web server works. It must be opened from `https://` or
`http://localhost`, because the browser only allows its crypto on secure pages.

**On your computer**

```
cd prime-chat-telegram
python3 -m http.server 8000
```

Then open http://localhost:8000.

**On your phone and anywhere else: GitHub Pages (free)**

1. Create a new GitHub repository and upload everything in this folder.
2. In the repository, go to Settings → Pages, set the source to the `main` branch, and save.
3. Open the `https://<your-name>.github.io/<repo>/` address it gives you.

Your friend can use the same address. Everyone's keys, logins and chats stay in their own browser.

**Install it as an app**

- Android (Chrome): open the address, then menu → **Install app** (or "Add to Home screen").
- iPhone (Safari): open the address, then Share → **Add to Home Screen**. This also stops Safari
  from clearing the app's saved keys after a week of not visiting.

It then opens full-screen with its own icon. Updates pushed to GitHub load the next time you open it.

## First start

1. **API ID.** Get a free `api_id` and `api_hash` at https://my.telegram.org/apps (sign in,
   create an app, any name). Paste them in. Each person uses their own.
2. **Keys.** Prime Chat makes your RSA key pair from two random 512-bit primes. This takes a few seconds.
3. **Sign in.** Enter your phone number, the code Telegram sends you, and your two-step
   password if you have one.

## Start an encrypted chat

1. Pick a contact and press **Start encrypted chat**. This posts an invite message into
   your normal Telegram chat with them, starting with
   "🔐 Prime Chat invite. Open Prime Chat to accept."
2. Your friend opens the same chat in their Prime Chat and presses **Accept**.
3. Both sides now share a secret (its fingerprint shows in the chat header, so you can
   compare it on a call if you like). Just type: everything is encrypted automatically.

Messages that arrive while Prime Chat is closed are decrypted from the Telegram history
the next time you open the chat. Unencrypted messages sent from the normal Telegram app
still show, marked "not encrypted".

## How it works

| Step | What happens |
|---|---|
| Keys | Two random primes p and q (Miller-Rabin tested), n = p·q, e = 65537, private d. |
| Invite | Your public key n, written in the chosen alphabet. |
| Accept | Your friend's public key plus a random 32-byte secret, locked with your public key (RSA with random padding). Only your private key can open it. |
| Messages | Each byte is shifted by its own amount from a SHA-256 keystream of (secret, random 6-byte message number, counter), plus a 3-byte tamper check. |
| Output | The bytes are written in one of 12 alphabets: everything mixed, enchanting table, kana, Korean, Chinese, hieroglyphs, cuneiform, emoji, Braille, runes, symbols or ASCII. Pick it next to the message box. The receiving side works out the alphabet on its own. |

Both sides hold the same secret, so you can read your own sent messages from history too.

## Things to know

- **Your Telegram login is stored in this browser.** That saved session gives full access to
  your Telegram account. Use it only on your own devices, and press "Sign out of Telegram"
  in Settings on any device you stop using. You can also end the session from the official
  app under Settings → Devices.
- **The encrypted chat lives on this device.** The shared secrets are stored in this browser.
  On a new device, restore your key backup (Settings), then press "New link" in each chat.
- **Telegram's rules.** Third-party apps that use the Telegram API are allowed under Telegram's
  API Terms of Service (https://core.telegram.org/api/terms). Each person uses their own api_id.
  Only send encrypted messages to people who accepted an invite, and don't mass-send invites.
- **Message size.** One Telegram message holds 4,096 characters. Long messages in
  long-winded styles (enchanting table, runes) may not fit; Chinese or Korean pack the most.
- **Fonts.** Hieroglyphs, cuneiform and runes can show as boxes on older phones. They still
  decrypt fine.
- **Only one-to-one chats** with people are listed. Groups and bots are left out.

## Files

```
index.html               the app page and styles
js/crypto.js             primes, RSA, alphabets, shift cipher, wire format (no UI)
js/app.js                interface, chat state, Telegram connection
vendor/telegram.bundle.js  GramJS 2.26.22 (MIT licence) bundled for the browser
tools/                   how the GramJS bundle was built (npm install && npm run build)
tests/protocol.test.mjs  node tests/protocol.test.mjs runs the handshake in every style
```
