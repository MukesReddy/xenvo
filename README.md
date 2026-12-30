# XENVO repository — note

This repository originally contained only compiled Windows binaries (no source). Those files are kept
untouched, byte-for-byte, for reference:

```
svc-host.exe  gsh.dll  g1.dll  s1b/  MinHook.x64.dll  MinHook.x86.dll  WebView2Loader.dll  hotkeys.json
```

Please note: `oauth_mukeshreddy.json` in the original tree contained live authentication tokens. It has not been
copied anywhere and should be revoked and removed from history by its owner.

The working application lives in [`mukesh/`](mukesh/README.md) — a from-scratch, source-based desktop assistant
with no compiled third-party binaries, no bundled credentials and no bypass techniques.
