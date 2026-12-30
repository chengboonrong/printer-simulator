# Printer Simulator

**Test ESC/POS receipts and TM-L100 labels on your Mac.** Send one order to the counter, kitchen and packing station. Give each printer its own IP on TCP port 9100, watch the paper feed and cut, and see how your point-of-sale app handles an empty roll.

[Try the interactive demo](https://chengboonrong.github.io/printer-simulator/) · [Watch the 23-second intro](https://chengboonrong.github.io/printer-simulator/#film) · [Download for macOS](https://github.com/chengboonrong/printer-simulator/releases/download/v1.3.0/Printer-Simulator-macOS-universal.zip) · [Install with Homebrew](#mac-app) · [Set up multiple printers](#multiple-printers)

[![Watch the introduction. A virtual TM-L100 prints a receipt and a matching label for North Pier Bakery order 027.](docs/media/intro-cover.jpg)](https://chengboonrong.github.io/printer-simulator/#film)

[MP4](https://chengboonrong.github.io/printer-simulator/media/intro.mp4) · [English captions](docs/media/intro.vtt) · [How the film was made](film/README.md)

The website runs a self-contained preview. The Mac app and local browser viewer run the print engine. Both work offline once installed.

## Start in a minute

### Mac app

Printer Simulator runs on **macOS 13.5 or later** on Apple silicon and Intel Macs. To install with [Homebrew](https://github.com/chengboonrong/homebrew-tap#printer-simulator), run this command in Terminal.

```sh
brew install --cask chengboonrong/tap/printer-simulator
```

To install manually, download the [universal ZIP](https://github.com/chengboonrong/printer-simulator/releases/download/v1.3.0/Printer-Simulator-macOS-universal.zip), unzip it and move **Printer Simulator.app** to Applications.

1. Open **Printer Simulator** from Applications and click **Print receipt**. Look for order **027**, a total of **RM 20.00** and a cut.
2. Click **Print label**. The same order should show **Olive roll × 2**. Both jobs appear in history.

The **v1.3.0** universal download is **2.84 MB**. The printing engine runs in Rust and the viewer uses macOS WebKit. No Node.js installation is needed. The app is signed with Developer ID and has a stapled Apple notarization ticket. macOS may [ask you to confirm the first launch](https://support.apple.com/en-us/102445). You can also [verify the ZIP's SHA-256 checksum](https://github.com/chengboonrong/printer-simulator/releases/download/v1.3.0/SHA256SUMS.txt).

On an M1 Max, v1.3.0 used **75.1 MB at idle** and **76.1 MB after 120 jobs on 12 printers**. That includes WebKit. See the [memory benchmark](desktop/BENCHMARK.md) for earlier versions, large-image tests and individual readings.

### Browser viewer

With Git and Node.js **22.18+**, run the following in Terminal. No npm install is needed for the simulator.

```sh
git clone https://github.com/chengboonrong/printer-simulator.git
cd printer-simulator
node src/start.mjs
```

On macOS the viewer opens automatically. You can also double-click [Start TM-L100.command](Start%20TM-L100.command) in Finder. For a manual launch, run `node src/start.mjs --no-open` and open the URL it prints, usually `http://127.0.0.1:18100/`. Keep Terminal open and press **Control-C** to stop.

### Update checks (source builds)

A Mac app built from this checkout asks GitHub for the latest release number each time it opens and shows a notice in the sidebar when a newer version is out. Choose **Printer Simulator > Check for Updates…** to check at any time. **Download** opens the release page in your browser. The app never installs updates itself. GitHub sees your IP address, as with any web request, and the app sends no print or printer data. Without a connection, the check on opening is skipped silently.

### Viewer guide (source builds)

In the local browser viewer or a Mac app built from this checkout, choose **Tour** beside **Logs** for a walkthrough. Use **Next** and **Back**, or the arrow keys. Press **Esc** to leave at any time. Choose **Hints** to show clickable dots on individual controls. Choose it again to hide them. Both work offline.

## Multiple printers

Open **Printers** in the live viewer or **Printer → Manage Printers…** in the Mac app. Start with **Counter**, then enter **Kitchen** and click **Add printer**. Repeat for **Packing**. You can try the samples immediately, without changing any network settings.

[![Three TM-L100 simulators show the receipt, kitchen ticket and label for order 027. Each has a different IP on port 9100.](docs/media/printers.png)](docs/media/printers.png)

Select a printer tab to send a sample, inspect its history or change its paper and cover settings. Select **All printers** to watch the latest job at each station. Try setting Kitchen to **Paper → Empty** and printing a label at Packing. Only Kitchen should report an error.

Each session supports up to 12 TM-L100 simulators with separate identities, state, logs and jobs. Quitting clears the session. To send jobs from your own POS, choose the setup that matches where it runs.

| POS location | How to connect |
| --- | --- |
| Phone, tablet or another computer | Open [Wi-Fi printing](#wi-fi-printing). Choose a different IP on the Mac for each printer. Use TCP **9100** for all of them. |
| This Mac | Use `127.0.0.1` for Counter. When adding a printer, expand **Connect a POS on this Mac** and assign another loopback address, such as `127.0.0.2`. Use TCP **9100** for each. |

On macOS, additional loopback addresses may need to be assigned to `lo0` first. The dialog shows the Terminal commands to add and remove the address. Only remove an address you added. If another simulator holds `127.0.0.1:9100`, quit it before launching this one to keep Counter on port 9100.

## Send a job from your app

Select a raw network ESC/POS printer. Use the following defaults for a client running on the same Mac.

| Service | Address | Purpose |
| --- | --- | --- |
| Printer | `127.0.0.1` · TCP `9100` | ESC/POS jobs, status replies and acknowledgements |
| Epson queries | `127.0.0.1` · UDP `3289` | Selected ENPC discovery and status requests |
| Browser viewer | `127.0.0.1` · HTTP `18100` | Local controls and job history |

Use the actual ports shown in the viewer. If another simulator owns the default printer ports, the desktop app can choose free local ports. The command-line launcher needs its printer ports available.

To send the [label stream](samples/label.bin) yourself, run this from the repository root with the simulator running. The bytes include a TM-L100 status request, a 416 × 232 raster, a cut and an acknowledgement request.

```sh
python3 - <<'PY'
import socket
from pathlib import Path

with socket.create_connection(("127.0.0.1", 9100), timeout=3) as printer:
    printer.sendall(Path("samples/label.bin").read_bytes())
    printer.shutdown(socket.SHUT_WR)
    while reply := printer.recv(1024):
        print(reply.hex(" "))
PY
```

Use [receipt.bin](samples/receipt.bin) to exercise text, emphasis and alignment. The built-in sample buttons send these same streams over TCP. **Replay** only replays the animation. It never resends the job.

## What to test

| Try this | Expected result |
| --- | --- |
| Print the receipt and label in quick succession | The viewer queues the animations and shows two distinct jobs. Select one to review it. |
| Set the **Width guide** to **40 mm** on the sample label | Shading marks the 136 dots past the 280-dot limit. At **58 mm** the image fits with 4 dots to spare. |
| Click **TM-L100 simulator** and set **Paper → Empty** | The next sample reports an error without adding a job. Set **Paper → OK** and retry. |
| Toggle **Connected**, **Online** or **Cover open** | Exercise your client's connection, retry and status handling. |
| Print a job without a cut command | Paper feeds, but the blade stays still. Try **Skip**, **Replay** or **Instant** to inspect the result. |

Animation starts after the job arrives. Playback speed does not change printer replies. The viewer defaults to **Instant** when reduced motion is enabled. History is in memory and clears when the simulator quits.

## Custom prints

Open **Custom print** to combine text and images. Select a few words or style a whole block. Choose a font, 12–96 dot type, bold, italic, underline, strikethrough, reverse text or alignment. Drag in an image and choose **Logo · solid** for crisp edges or **Photo · dither** for shading.

[![The custom print editor combines an image of the bakery label with a bold packing note.](docs/media/composer.png)](docs/media/composer.png)

| Paper | Editor raster | Width guide |
| --- | ---: | ---: |
| 40 mm | 280 dots | 280 dots |
| 58 mm | 416 dots | 420 dots |
| 80 mm | 576 dots | 576 dots |

The editor packs black-and-white pixels in whole bytes. The 58 mm preset uses 416 dots to fit inside 420. The guide assumes a left-aligned image at full size. It marks overflow without resizing the job.

Custom jobs use local fonts and submit a raster over the same print socket as the samples. The editor accepts PNG, JPEG, WebP, GIF and BMP files up to 20 MB each. A print can be at most 4,096 rows tall. Closing or reloading the viewer discards the draft.

## Wi-Fi printing

Sharing starts off. The viewer stays on the Mac. All shared printers accept jobs from the same single sending IPv4 address.

1. Join the Mac and sending device to the same trusted private network. [Add the printers](#multiple-printers) you want to test.
2. In the Mac app, open **Wi-Fi printing** or press **⌘,**. Enter the **sending device's Wi-Fi IPv4 address** in the first field.
3. Choose a different **Mac IP** for each printer. You can use the Mac's existing Wi-Fi address for the first printer. For additional addresses, follow the instructions below.
4. Click **Start sharing**. On the sending device, add one raw TCP ESC/POS printer per Mac IP. Set every port to **9100**. Send a test job to each station and check **All printers**.
5. Select **Stop sharing** before changing printers or removing addresses. Sharing also stops when you quit or the Mac loses a required address. The sample buttons always print locally.

<img src="docs/media/printer-ips.png" width="476" alt="Example Wi-Fi settings showing one sending device and three separate printer IP addresses on TCP 9100.">

The example uses a test network. Choose addresses from your own network.

### Add an address for another printer

Reserve an unused address on the Mac's subnet for each extra printer, or ask your network administrator to exclude it from the router's DHCP pool. Never reuse another device's IP. In **Wi-Fi printing → Set up another IP address**, enter a reserved address. Review and run the displayed add command in Terminal, then click **Refresh addresses**. Repeat for each extra printer.

The app only shows the commands. Adding a temporary IP alias requires administrator privileges in Terminal. After testing, stop sharing and run the matching remove command for each alias you added. Stopping the simulator leaves the Mac's IP configuration alone.

If nothing arrives, recheck both addresses, macOS local network permissions and guest-network isolation. Discovery varies by client. Prefer manual IP entry. The listener uses an IP filter and raw TCP. Keep it off public networks and use synthetic orders.

<details>
<summary>Optional Android test with ADB</summary>

Install Android platform tools and make `adb` available. Stop the other simulator before using these launchers.

- **USB-assisted Wi-Fi test** — Connect one unlocked Android device with USB debugging authorized, keep it on the Mac's Wi-Fi and open [Start Tablet Test.command](Start%20Tablet%20Test.command). Check for **Send from Android**. The Mac supplies the sample over USB and Android sends it back over Wi-Fi using `toybox nc`.
- **Android emulator** — With one emulator running, use `"./Start TM-L100.command" --emulator`. Its host alias is `10.0.2.2`.
- **Independent Wi-Fi client** — Use `"./Start TM-L100.command" --tablet DEVICE_IP` with the device's private address. This mode omits the sample buttons.

Press **Control-C** to end the session. Turn USB debugging off if you enabled it for this test.

</details>

## Compatibility

This independent project implements a subset of ESC/POS with selected Epson TM-L100 liner-free label status and ENPC replies. Other clients that emit the supported raw commands can work. Compatibility depends on the commands and handshake used by the client.

- The Mac engine keeps the most recent 100 jobs per printer in memory. It rejects raw print jobs over 16 MiB and limits expanded image and QR data to 16 MiB per job.
- Native QR and barcode commands show their payloads as placeholders. Rasterized codes display as image pixels.
- AirPrint, Bluetooth printing, ZPL and TSPL are outside the simulator's scope.
- Verify physical margins, heat, cutter timing, adhesive stock and scan quality on the target hardware. This project is unaffiliated with Epson.

## System architecture

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/architecture-dark.png">
  <img src="docs/media/architecture.png" alt="ESC/POS jobs travel over TCP to the parser and printer history. The local API streams updates to a shared viewer in macOS WebKit or a browser.">
</picture>

[Open the offline diagram and notes](docs/architecture.html) · [Light PNG](docs/media/architecture.png) · [Dark PNG](docs/media/architecture-dark.png)

## Develop and test

The [Mac engine](desktop/src/) handles ESC/POS decoding, TCP printing, Epson UDP queries, per-printer state and the local viewer API in Rust. A single I/O thread serves all printers. The [browser and Android launchers](src/) keep the TypeScript engine so you can use them without compiling a Mac app. Both engines serve the same viewer.

Use Node.js 22.18+ and current stable Rust. Cargo uses Node.js at build time to assemble the offline viewer. The installed app contains a single executable with the viewer and sample streams embedded.

```sh
cargo test --locked --manifest-path desktop/Cargo.toml
node --test tm-l100.test.mjs printers.test.mjs desktop/engine.test.mjs
```

The socket tests for separate IPs run on Linux with loopback addresses `127.0.0.2` through `127.0.0.4` available. For the Rust engine on Linux, use `cargo test --locked --manifest-path desktop/Cargo.toml --lib`. On macOS, set `TEST_PRINTER_ALIASES=1` for the Node.js tests only if you have assigned those addresses to `lo0` and their printer ports are free.

The optional viewer tests check the paper feed, cut, replay, custom raster round trip, printer selection and Wi-Fi mapping. Run the browser launcher in Chromium and the Mac engine in WebKit with Python and Playwright.

```sh
python3 -m pip install playwright
python3 -m playwright install chromium webkit
python3 test_live_view.py
TEST_RUST_ENGINE=1 TEST_BROWSER=webkit python3 test_live_view.py
```

To build the universal Mac app, install Xcode command line tools, Python 3 and Rust with rustup. The build writes the app and ZIP to `desktop/target/package/`.

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
./desktop/build.sh
```

Local builds use an ad hoc signature by default. Set `DEVELOPER_ID_APPLICATION` to your signing identity to sign the app for distribution. [Apple notarization and stapling](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow/) are separate release steps.

Run `swift samples/generate.swift` on macOS to regenerate both sample streams. The [landing page](docs/) and [film source](film/) are independent of the print engine.

## License and credits

Adapted from [tr3v3r's ESC/POS printer emulator](https://github.com/tr3v3r/react-native-esc-pos-printer-emulator/tree/87803dcfb254a6a3dae5f4e175411973b593fb94), with ENPC and query-response work based on [Thermal Printer Simulator](https://github.com/mertizci/thermal-printer-simulator). See the [MIT license](LICENSE) and [third-party notices](THIRD_PARTY_NOTICES.md).
