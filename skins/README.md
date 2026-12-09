# Bundled classic skins

The five source archives in `source/` are vendored locally. `npm run build:skins` compiles them into offline CSS data URLs, palette manifests, and optional cursor files under `assets/skins/`. Packaging includes those generated files inside `resources/app.asar`; the player never downloads skins at runtime.

| Skin | Source |
| --- | --- |
| Winamp Base 2.91 | https://github.com/captbaritone/webamp/tree/master/packages/webamp/assets/skins/base-2.91 |
| Winamp 5 Classified | https://github.com/ryokun6/ryos/blob/main/public/skins/Winamp5_Classified_v5.5.wsz |
| Mac OS X Aqua | https://github.com/ryokun6/ryos/blob/main/public/skins/Mac_OS_X_-_Aqua.wsz |
| TopazAmp | https://github.com/ryokun6/ryos/blob/main/public/skins/TopazAmp.wsz |
| Nucleo NLog v2G | https://github.com/ryokun6/ryos/blob/main/public/skins/NucleoNLog.wsz |
| Pip Boy 2000 | https://github.com/ryokun6/ryos/blob/main/public/skins/PipBoy2000.wsz |

The original skin artwork belongs to its respective authors. Inclusion here preserves the source links; no new ownership or license over that artwork is claimed.

## Webamp compiler mappings

`compiler/skinSprites.ts` and `compiler/skinSelectors.ts` are vendored from:

- https://github.com/captbaritone/webamp/blob/master/packages/webamp/js/skinSprites.ts
- https://github.com/captbaritone/webamp/blob/master/packages/webamp/js/skinSelectors.ts

Webamp code is MIT licensed. The license is included at `assets/skins/LICENSE.webamp.txt` and is packaged with the application.

To change the bundled set, edit `skins/skins.json`, place the referenced archives in `skins/source/`, and run `npm run build:skins` before packaging.
