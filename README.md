# E-Mike — your phone is the mic 🎤

Turn one phone into a live microphone. Every other phone or laptop in the
room becomes the speaker.

**How it works**

1. On the mic phone, open the site, choose **🎤 Mic**, tap **Create new room**.
   You get a 6-digit code. Allow microphone permission.
2. On each speaker phone/laptop, open the site (or the invite link), choose
   **🔊 Speaker**, enter the code, tap **Join room**, then
   **Tap to enable sound**.
3. Speak into the mic phone — your voice plays live on all speaker devices.
   One mic can feed many speakers. Only one mic per room.

Audio travels **peer-to-peer with WebRTC** (Opus codec, echo cancellation,
noise suppression, auto gain). The Node.js server only serves the page and
relays WebSocket signaling (room membership + offer/answer/ICE). It never
hears or stores your voice.

> ⚠️ **Feedback:** keep the mic phone away from the speakers, or use
> headphones on the speaker side. If the mic hears its own voice from a
> speaker, you get a loud feedback sound.

> 🔒 **HTTPS required:** browsers only allow microphone access on secure
> (https://) pages. Render gives you HTTPS automatically. Opening the site
> over plain http:// on a phone will block the mic.

## Files

| File | Purpose |
|---|---|
| `server.js` | Everything: web page (embedded) + signaling server |
| `package.json` | Node app info, single dependency `ws` |
| `render.yaml` | Render free web service config |
| `README.md` | This file |

Requires Node.js >= 18.

## Run locally

```bash
npm install
npm start
# open http://localhost:3000  (mic works on localhost too)
```

## Deploy free on Render (from a phone)

1. Create a new **public** GitHub repository, e.g. `E-MIKE`.
2. Upload these 4 files (`server.js`, `package.json`, `render.yaml`,
   `README.md`) to the repo root — no folders.
3. On [render.com](https://render.com): **New → Web Service** (not Static
   Site). If your repo is not listed, use the **Public Git Repository** tab
   and paste the repo URL.
4. Settings: Language **Node**, branch `main`, Build Command `npm install`,
   Start Command `npm start`, instance type **Free ($0)**.
5. Deploy, wait for **Live**, open your `https://….onrender.com` link.
6. To update later: replace `server.js` in GitHub (same filename), then in
   Render use **Manual Deploy → Deploy latest commit** (public-repo deploys
   may not auto-deploy).

## Honest limitations

- **Free tier sleeps** after ~15 minutes idle; first load can take
  30–60 seconds. Open the link a minute before you need it.
- **No TURN server.** Connections use public Google STUN only. Same Wi-Fi
  works best. On some mobile networks (strict NAT), mic and speaker may fail
  to connect — try same Wi-Fi first.
- **Feedback** is real physics: mic + speaker in the same room will howl if
  too close/loud. Distance and headphones fix it.
- **Screen lock** may pause the mic or speaker audio on some phones. Keep
  the page open and screen awake while using.
- Rooms are in-memory on one server instance; a restart clears all rooms.
- One mic per room; up to 19 speaker devices.
