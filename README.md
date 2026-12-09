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

## Desktop app (Windows)

There is also a Windows app with a tray icon, background receiving and notifications. See
[desktop/README.md](desktop/README.md).

## First start

1. **API ID.** Get a free `api_id` and `api_hash` at https://my.telegram.org/apps (sign in,
   create an app, any name). Paste them in. Each person uses their own.
2. **Keys.** Prime Chat makes your RSA key pair from two random 512-bit primes. This takes a few seconds.
3. **Sign in.** Enter your phone number, the code Telegram sends you, and your two-step
   password if you have one.

## Start an encrypted chat

1. Pick a contact and press **Start encrypted chat**. This posts an invite message into
   your normal Telegram chat with them: a 🔐 followed by your public key in the chosen style.
2. Your friend opens the same chat in their Prime Chat and presses **Accept**.
3. Both sides now share a secret (its fingerprint shows in the chat header, so you can
   compare it on a call if you like). Just type: everything is encrypted automatically.

## Chat list, mute and hide

The chat list keeps the chats with the newest messages at the top. Each chat's **⋯** menu has:

- **Mute notifications:** no notifications and no tray badge for that chat; a grey dot still shows new messages.
- **Hide this chat:** removes it from the list and Prime Chat ignores it completely (no notifications,
  no automatic key handling) until you unhide it from **Hidden chats** at the bottom of the list.
- **New link** / **New group key:** replace the chat's secret.

Mute and hide are saved per device.

## Message styles

Press **Style** next to the message box:

- **Single alphabet:** one of the 11 alphabets, or **Random** for a different one on every message.
- **Mix of 3:** three alphabets taking turns, or **Random** for a different combination of three on every message.
- **Everything mixed:** all 11 alphabets in one message.

Whoever receives the message doesn't need the same setting: their app works out the style by itself.

## Group chats

1. Open a Telegram group and press **Start encrypted group**. This posts a 🔐 message with your public key.
2. Everyone else with Prime Chat sees **Join**. Pressing it posts their public key, and a member's app
   sends them the group secret automatically, locked with their own key (the person who holds the
   key answers at once; if they are offline, any member's app does it after 2 minutes).
3. When someone leaves the Telegram group, the apps notice within a few minutes and send a new group
   key to everyone still in it, so the person who left can't read anything after that.
4. The key-lifetime setting works for groups too. **New group key** in the chat's ⋯ menu replaces the key by hand.

Use it in groups where everyone has agreed to use Prime Chat: members without it only see 🔐 gibberish.
Group keys are handed out locked with each member's long-term key, so groups have weaker forward
secrecy than one-to-one chats (someone who later stole a member's key could open old group keys
still in the history). Best for small groups, up to around 30 people.

## Photos

Press 📷 next to the message box, paste a photo, or drag one into the chat. Prime Chat redraws it
first, which removes hidden metadata such as GPS location and camera details and limits it to
2560 px. It is then encrypted with its own random key (AES-256-GCM) and sent as a plain file with a
random name and no extension. The photo's key travels in the file's caption, in your chosen style, sealed with the chat
secret. Telegram, and anyone without Prime Chat, only sees a meaningless file. Photos under 5 MB
load by themselves; tap one to see it full size. When a chat secret expires, its photos can't be
opened anymore either.

## Several devices (PC and phone)

1. On the device that already works, open **Settings → Add another device of yours**, choose a
   passphrase (10+ characters) and press **Send keys to my other devices**. Your keys go into your
   Telegram Saved Messages, locked with that passphrase.
2. Open Prime Chat on the other device and sign in. It finds the locked keys and asks for the passphrase.
3. From then on every chat secret, including new ones from key rotation, is copied to your Saved
   Messages locked with your own key, so every device reads every chat. Telegram only sees gibberish.

If a device already made its own keys, use **Settings → Get keys from my other device** with the
same passphrase. "Remove key transfer" in Settings deletes the locked keys from Saved Messages once all your devices are set up.

## Keys that don't last forever

Each chat has a key lifetime in its header: forever, weekly, daily, hourly or every 10 minutes.
When it runs out, the apps agree a fresh secret with a Diffie-Hellman exchange over the RFC 7919
2048-bit safe prime, then delete the old secret (and its copy in Saved Messages) after a 5-minute
grace period. Old messages then can't be opened by anyone, even with your RSA key. This is called
forward secrecy. The setting applies to both people in the chat.

Rotation happens on whichever device you are looking at. If the other person's app is closed, the
rotation finishes the next time they open the chat.

## Forget-on-close mode

Settings → **On this device → Forget everything when I close the app** keeps your keys, chat
secrets and Telegram login only until the app or tab closes. Next time, sign in and enter your
passphrase again. Useful on a borrowed computer. Each sign-in shows up as a new session under
Telegram → Settings → Devices, where you can end old ones.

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
| Rotation | Diffie-Hellman with fresh private numbers over the ffdhe2048 safe prime, sent inside sealed messages; old secrets deleted after the chosen lifetime. |
| Devices | Chat secrets are posted to your Saved Messages, RSA-locked with your own public key. Your keys move between devices locked with a passphrase (PBKDF2, 600,000 rounds, AES-GCM). |
| Photos | Redrawn (metadata removed), AES-256-GCM with a fresh key per photo, uploaded as an extensionless file; the key rides in a sealed caption. |
| Output | The bytes are written in one of 12 alphabets: everything mixed, enchanting table, kana, Korean, Chinese, hieroglyphs, cuneiform, emoji, Braille, runes, symbols or ASCII. Pick it next to the message box. The receiving side works out the alphabet on its own. |

Both sides hold the same secret, so you can read your own sent messages from history too.

## Things to know

- **Your Telegram login is stored in this browser.** That saved session gives full access to
  your Telegram account. Use it only on your own devices, and press "Sign out of Telegram"
  in Settings on any device you stop using. You can also end the session from the official
  app under Settings → Devices.
- **Telegram's rules.** Third-party apps that use the Telegram API are allowed under Telegram's
  API Terms of Service (https://core.telegram.org/api/terms). Each person uses their own api_id.
  Only send encrypted messages to people who accepted an invite, and don't mass-send invites.
- **Message size.** One Telegram message holds 4,096 characters. Long messages in
  long-winded styles (enchanting table, runes) may not fit; Chinese or Korean pack the most.
- **Fonts.** Hieroglyphs, cuneiform and runes can show as boxes on older phones. They still
  decrypt fine.
- **Chats listed:** one-to-one chats with people, and groups. Channels and bots are left out.

## Files

```
index.html               the app page and styles
js/crypto.js             primes, RSA, alphabets, shift cipher, wire format (no UI)
js/app.js                interface, chat state, Telegram connection
vendor/telegram.bundle.js  GramJS 2.26.22 (MIT licence) bundled for the browser
tools/                   how the GramJS bundle was built (npm install && npm run build)
tests/protocol.test.mjs  node tests/protocol.test.mjs runs the handshake in every style
tests/three_devices.py   python tests/three_devices.py: two people, three devices, rotation and expiry
tests/group_chat.py      python tests/group_chat.py: group start, join, handout, member leaving
desktop/                 Windows app (Electron) with tray icon; see desktop/README.md
```
