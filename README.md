# Hand helper

A phone helper for American mah jongg. Photograph your 14 tiles, fix any it wasn't sure of, and tap the bulb to see the two hands you're closest to.

Everything runs in the phone's browser. Photos never leave the phone.

The card is locked. `card.enc` can only be read with the full family link, so the app shows no suggestions without it.

## Files

| File | What it does |
| --- | --- |
| `index.html`, `app.js` | The screen |
| `match.js` | Finds the nearest hands |
| `card.enc` | The card, encrypted (AES-GCM) |
| `reader.js`, `finder.onnx`, `namer.onnx` | Read tiles from a photo |
| `willow.set` | What the scanner learned about the family's tile set |
| `ort.mjs`, `ort.wasm`, `ort.wasm.gz` | Runs the scanner's models |

## Credits

- Tile scanner by [Stalefish Labs](https://github.com/stalefishlabs/american-mahjong-tile-scanner), v1.0.1. Code: MIT. Model files (`finder.onnx`, `namer.onnx`), unchanged: [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Trained in part on tile pictures from Wikimedia Commons by Cangjie6 and Albertomos (CC BY-SA 4.0), and on Jon Chan's "Mahjong" photo set on Roboflow Universe (CC BY 4.0). Starting weights from torchvision's ImageNet models.
- [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.31.1 by Microsoft: MIT.

License texts are in `licenses/`.
