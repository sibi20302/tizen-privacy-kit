# Tizen Privacy Kit

Cut ads and viewing-data tracking on a Samsung (Tizen OS) TV. Retail Samsung TVs have no ADB and no shell, so
preinstalled apps cannot be disabled the way they can on Android TV
([Tizen notes](https://github.com/Gathin23/cleanyourtv/blob/main/docs/devices/samsung-tizen.md) from the
[CleanYourTV](https://github.com/Gathin23/cleanyourtv) project, which inspired this one; not affiliated).
If you mainly want a replacement home screen, try [AeroTizen](https://github.com/helalaou/AeroTizen) first: it can
also bring the Home button back to its launcher, which this one cannot. This repo does the parts that Tizen does allow:

| Part | What it does | Needs |
|---|---|---|
| **1. CleanHome launcher** (`launcher/`) | A clean full-screen home: clock, four-app dock, focused app name with a colour glow taken from its icon, an all-apps grid (4 to 7 per row), Inputs (HDMI) and Settings shortcuts, and pin, move or hide apps from the remote | Developer Mode, a free Samsung certificate, the Tizen CLI |
| **2. Privacy settings by remote** (`scripts/tv.py`) | Sends remote keys over the network so you can walk the ad and viewing-data settings from your computer, record the walk once and replay it after a reset or firmware update | Nothing on the TV beyond pressing Allow once |
| **3. DNS blocklists** (`dns/`) | Two lists for Pi-hole, AdGuard Home or NextDNS: ads and viewing-data tracking, and a riskier list that can break things | A DNS filter on your network |

## What it cannot do (read first)

- **The Home button still opens Samsung Home.** CleanHome is an app you land on, not a replacement system home. With
  *Autorun Last App* on, the TV reopens it after standby (seen in one test on a 2024 set), but a full restart or the
  Home button takes you back to Samsung's screens.
- **Nothing is removed or disabled.** Samsung's apps stay installed. The launcher only chooses what it shows.
- **Inputs open inside CleanHome.** HDMI is shown in CleanHome's own full-screen TV window (Samsung's TV Window
  API), and Back returns to the launcher. This is not the same as switching source from Samsung's Source menu;
  HDMI-CEC and game mode behaviour there is untested.
- **Ads inside streaming apps are untouched** by any of this.
- **Built without a TV.** The launcher was tested in desktop Chrome against a stand-in for Samsung's APIs, and
  `tv.py` against a fake TV on the same protocol. On-TV behaviour is unverified until someone runs it.

## 1. CleanHome launcher

### One-time setup

1. **TV, Developer Mode:** open *Apps*, then type `1 2 3 4 5` on the remote's number pad (or on-screen keypad).
   Turn Developer Mode **On**, enter your computer's IP address as *Host PC IP*, and restart the TV by holding Power
   until it turns off and on again.
2. **Computer, Tizen CLI:** install the
   [Tizen Studio CLI](https://developer.samsung.com/smarttv/develop/getting-started/setting-up-sdk/installing-tv-sdk.html),
   then use its Package Manager to add *Samsung Certificate Extension* and the TV extensions. On Apple Silicon the
   bundled `sdb` runs under Rosetta. Put `tizen` and `sdb` on your `PATH`.
3. **Certificate:** in Certificate Manager, create a **Samsung** certificate profile (sign in with a Samsung
   account, choose TV, *Public* privilege) and add your TV's **DUID**, which Device Manager shows once `sdb connect <tv-ip>:26101`
   works. Keep the certificate files and passwords out of this folder and out of any repository.
4. In Device Manager, choose **Permit to install applications** for the TV.

### Build and install

```sh
scripts/build.sh <certificate-profile-name> <tv-ip>
```

The script copies `launcher/` to a temporary folder (the Tizen CLI fails on paths with spaces), packages
`CleanHome.wgt`, saves a copy in `build/`, and installs it. Leave out the IP to only build.

### Make it the screen you land on

Note the current values first so you can undo them. Depending on the year, the setting is under
*Settings > General > Start Screen Options* or *All Settings > Advanced features > Start Screen Options*.

- **Autorun Last App:** On
- **Start with Smart Hub Home** (or *Autorun Smart Hub*): Off

Open CleanHome once from *Apps*. Standby and resume should now bring it back.

### Using it

| Remote | On the home screen |
|---|---|
| Arrows | Move between the top bar, dock and grid |
| OK | Open the app or button |
| Hold OK, or **Red** | App menu: Open, Add to or Remove from dock, Move, Hide from home |
| Move mode | Arrows move the app; OK or Back drops it |
| Back | Close a menu or leave an HDMI input |
| *Launcher* button | Apps per row, animations on/off, show hidden apps, refresh the app list, reset layout |

Layout choices are saved on the TV and survive restarts. To theme it, edit `THEME` at the top of
`launcher/app.js` (default dock apps, dock size, columns, background, accent) and rebuild.

### Preview without a TV

Open `launcher/index.html` in Chrome. `dev-mock.js` stands in for Samsung's APIs with sample apps and two HDMI
inputs. Use the arrow keys, Enter (hold it for the app menu), F1 for Red, and Esc for Back. `scripts/check.sh` runs
the scripted test of the same page in headless Chrome.

## 2. Privacy settings by remote (`scripts/tv.py`)

Python 3.8 or newer, standard library only. Find the TV's IP under *Settings > General > Network > Network Status*.

```sh
python3 scripts/tv.py info 192.168.1.50      # model, Tizen API version, developer mode (no MACs or IDs)
python3 scripts/tv.py pair 192.168.1.50      # press Allow on the TV; the token goes to the macOS Keychain
python3 scripts/tv.py remote 192.168.1.50 --record macros/privacy-mytv.txt
python3 scripts/tv.py play 192.168.1.50 macros/privacy-mytv.txt
python3 scripts/tv.py apps 192.168.1.50      # installed apps and their IDs
python3 scripts/tv.py launch 192.168.1.50 <appId>
```

`remote` turns your keyboard into the remote (arrows, Enter = OK, Backspace = Back, `m` = Settings, `h` = Home,
`#` adds a note to the recording) while you watch the TV. `play` replays a recording **one step at a time**: Enter
sends the step, `s` skips it, `q` stops. Add `--auto` only once a recording is known to work on that TV. Menus
differ by model, year, region and firmware, so a recording from one TV is not a recipe for another.

If pairing is refused, allow the device under *Settings > General > External Device Manager > Device Connection
Manager*.

### What to turn off

Menu names move between years. On 2022 and later sets, look under *Settings > All Settings > General & Privacy >
Terms & Privacy > Privacy Choices*. Some sets have it under *Settings > Support > Terms & Privacy*, and older ones
under *Smart Hub > Terms & Policy*.

- **Viewing Information Services**: Samsung's ACR, which identifies what is on screen, HDMI included. Older sets call
  it *SyncPlus and Marketing*.
- **Interest-Based Advertisements**: ads targeted on that data. Ads still appear; they are just not personalised.
- **Voice Recognition Services**: if you do not use voice control.
- **Autorun Smart Hub**: in *Start Screen Options*, as in step 1.

Check them again after firmware updates.

## 3. DNS blocklists (`dns/`)

- `samsung-ads-tracking.txt`: ad servers and the viewing-data (ACR) endpoints. Start here.
- `samsung-may-break.txt`: wider telemetry and services. Community reports say parts of it break the app store,
  clock sync, some app sign-ins and **firmware updates**. Add one line at a time and test.

Both come from community Pi-hole lists and are not verified by this project. If nothing shows up in your DNS log,
the TV may be using its own DNS server; make it use yours, for example by redirecting outbound port 53 at the router.

## Undo

- **Launcher:** remove CleanHome from *Apps* (select it, then *Delete*), or run
  `tizen uninstall -p CYTVTIZEN1.CleanHome -s <tv-ip>:26101`. Set Start Screen Options back to the values you
  noted, and turn Developer Mode off with the same `12345` keypad.
- **Privacy settings:** turn the same toggles back on.
- **DNS:** remove the lists from your filter.
