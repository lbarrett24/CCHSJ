# Secret Hitler in the browser

A free web version of Secret Hitler for 5 to 10 players, each on their own phone or computer. It is a static site, so GitHub Pages can host it. There are no accounts, no server and no build step.

## Put it online

1. Get these files onto the `main` branch.
2. Open **Settings → Pages**. Under *Build and deployment*, choose **Deploy from a branch**, then `main` and `/ (root)`, and save.
3. After a minute or so the site is at `https://<your-username>.github.io/<repo-name>/`. This copy is at <https://lbarrett24.github.io/CCHSJ/>.

GitHub Pages needs a public repository unless you have a paid GitHub plan.

## Play

1. One person opens the site, enters a name and picks **Start a new room**.
2. They share the link, QR code or 6-character code.
3. When everyone is in, the host puts the players in seating order and starts.

**The host's page must stay open**, because the game runs there. A laptop is a good choice. If the host reloads, the game resumes.

**Checking your role:** press and hold the button at the bottom of the screen, and let go to hide it. It looks the same for every role.

**Switched phones mid-game?** Open the link on the new one. The host gets a prompt to give you your seat back.

## How it works

- `js/engine.js` has the rules. `js/host.js` runs the game in the host's browser.
- `js/net.js` passes messages through free public MQTT relays, listed in `js/config.js`. It uses all it can reach at once. **Menu → Connection** shows how many are connected.
- Messages are encrypted with a key made from the room code. Roles, hands and votes are encrypted again for each player, so other players can't read them.
- The host's browser holds every secret. The page never shows them, but a host who digs through developer tools could find them. Choose a host you trust.

Run the rules tests with `node --test tests/*.test.mjs`. To run the site locally, use `python3 -m http.server` and open `http://localhost:8000`.

## Credits and licence

An unofficial adaptation of [Secret Hitler](https://www.secrethitler.com) by Mike Boxleiter, Tommy Maranges, Max Temkin and Mac Schubert, licensed under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). This version has a new interface and artwork, and is shared under the same licence for non-commercial use. `vendor/qrcode.js` is MIT licensed. The fonts, Archivo and League Gothic, are under the SIL Open Font License.
