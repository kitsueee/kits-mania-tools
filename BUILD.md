# Building Kits Rhythm Game Tools

1. Dan helper (needs Rust and a C++20 compiler). On Windows:
   `cd dancalc && cargo build --release`, then copy `target/release/dancalc.exe` to `app/bin/dancalc.exe`.
2. App: `cd app && npm install && npm start` to run it, or
   `npx @electron/packager . "Kits Rhythm Game Tools" --platform=win32 --arch=x64 --icon=assets/icon.ico --ignore=^/bin --extra-resource=bin/dancalc.exe`
   to build it, then copy THIRD_PARTY_NOTICES.txt next to the exe.

## Releases

Bumping `version` in `app/package.json` on main (or pushing a matching tag like `v1.6.7`) runs `.github/workflows/release.yml`,
which builds the helper and the app on Windows and publishes the release with
`Kits-Rhythm-Game-Tools-Windows-<version>.zip` and `Kits-Rhythm-Game-Tools-source-<version>.zip` (plus a copy of the Windows zip under the old name, `Kits-Mania-Tools-Windows-<version>.zip`, for installs from before the rename).
Put the release notes in `release-notes/v<version>.md` before tagging, or GitHub writes them from the commits.
The workflow can also be run by hand from the Actions tab for an existing tag.
