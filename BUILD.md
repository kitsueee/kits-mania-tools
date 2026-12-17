# Building Kits Mania Tools

1. Dan helper (needs Rust and a C++20 compiler). On Windows:
   `cd dancalc && cargo build --release`, then copy `target/release/dancalc.exe` to `app/bin/dancalc.exe`.
2. App: `cd app && npm install && npm start` to run it, or
   `npx @electron/packager . "Kits Mania Tools" --platform=win32 --arch=x64 --icon=assets/icon.ico --ignore=^/bin --extra-resource=bin/dancalc.exe --asar`
   to build it, then copy THIRD_PARTY_NOTICES.txt next to the exe.
