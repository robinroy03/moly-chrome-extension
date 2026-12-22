<p align="center">
  <img src="extension/icons/moly-128.png" alt="Moly's icon" width="96">
</p>

<h1 align="center">Moly for Chrome</h1>

<p align="center">
  A few minutes per site, every few hours. Not a daily quota that's gone an hour after you wake up.
  <br>
  The browser sibling of <a href="https://trymoly.com">Moly</a>, the Android app.
</p>

Give each site a limit, like 5 minutes in any 2 hours. Spend it and the site
is walled until the minutes come back. The window keeps moving: as old use
slides out the back, those minutes return, so there's no midnight reset.

## Install

1. Open `chrome://extensions` and switch on **Developer mode**.
2. Click **Load unpacked** and pick this repo's `extension/` folder.

There is no build step: the folder is the extension.

### Starting with a list

Copy `seed.example.json` to `extension/seed.json` and fill it in before
installing, and Moly starts with those limits. It is read once, on install,
and git ignores it.

## How it counts

- A site is in use while its tab is in front in the focused Chrome window.
  Another tab, another app or a locked screen stops the count.
- A limit covers the site's subdomains. Each site has its own minutes.
- A walled site opens again once a whole minute is back.
- Everything stays in this browser. Moly sends nothing anywhere.
- It doesn't run in incognito windows.

## Development

```sh
pnpm install     # also switches the pre-commit hook on
pnpm check       # lint, types, unit tests: what the hook and CI run
pnpm format      # apply the formatter

pnpm exec playwright install --no-shell chromium   # once
pnpm test:e2e    # the real extension in a real Chromium
```

`CHROMIUM_PATH` points the browser tests at another Chromium or Chrome for
Testing. Regular Chrome won't do: it no longer loads extensions from the
command line.

- `extension/src/limits.js` decides everything, as pure functions. A change
  there comes with a unit test.
- `extension/src/background.js` watches the tabs and puts the wall up.
- A change to the popup or the wall comes with a test in `test/e2e/`.

## License

[MIT](LICENSE). The fonts are under the [Open Font License](extension/fonts/README.md).
