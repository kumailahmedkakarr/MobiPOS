# Installing MobiPOS as an app

Requirements: the site must be opened over **HTTPS** (or `localhost`) and loaded **once while online** so the app files and shop data are saved on the device.

**Android (Chrome/Edge/Samsung Internet)** – open the shop URL → sign in → menu ⋮ → *Install app* (or *Add to Home screen*). Settings → *Offline & sync* shows an **Install app** button when the browser offers it. It then opens full-screen, without the address bar.
**iPhone / iPad (Safari)** – Share → *Add to Home Screen*. (Safari has no install button the app can trigger.)
**Windows / Mac / Chromebook (Chrome, Edge)** – install icon at the right of the address bar, or menu → *Install MobiPOS*.

Desktop limits to know: the installed window behaves like a normal app but is still the browser engine underneath; Firefox desktop and some Linux setups do not support installing; clearing "site data" in the browser removes saved offline data and any **unsynced sales** (sync first). Bluetooth/USB printing from a browser is limited (see Printing in README); the installed app does not change that.

**Updates:** when a new version is published the top bar shows *A new version is ready → Update now*. It never reloads by itself, and refuses while a sale is in the cart. Settings → *Offline & sync* → *Check for updates* shows the server version, build id and the build this device runs.
**Sign-out:** removes shop data from the device; unsynced sales are kept and sync after the same user signs in again.
