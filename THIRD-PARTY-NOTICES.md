# Third-party notices

## T3 Code (MIT)

dummyPlane's engine is the official T3 Code program (`t3`), downloaded from its own release. Its Chat view can be built
from the T3 Code source (https://github.com/pingdotgg/t3code, the tag pinned in `t3/lock.json`), changed by dummyPlane
and shown under dummyPlane's own name and brand. It is unofficial: dummyPlane is not affiliated with, endorsed by or
maintained by T3 Tools, Inc. "T3 Code", "T3 Connect", "T3 Tools", the T3 wordmark, logos and icons are T3 Tools, Inc.'s
marks (their TRADEMARK.md) and are not used by dummyPlane.

The parts of the T3 Code source the Chat view is built from (`vendor/t3code`, copied by `t3/sync.mjs`): `apps/web`,
`packages/client-runtime`, `packages/contracts`, `packages/shared` and the workspace packages they use, listed in
`t3/manifest.json`. The notices of the packages they bundle are in the built client's `third-party-licenses.json`, which
the client's own Settings › Open-source licences page shows.

```
MIT License

Copyright (c) 2026 T3 Tools Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## QR Code generator library (MIT)

The QR code of a pairing link (Settings › Web access) is made with the Rust crate `qrcodegen`.

```
QR Code generator library (Rust)

Copyright (c) Project Nayuki. (MIT License)
https://www.nayuki.io/page/qr-code-generator-library

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of
the Software, and to permit persons to whom the Software is furnished to do so,
subject to the following conditions:
- The above copyright notice and this permission notice shall be included in
  all copies or substantial portions of the Software.
- The Software is provided "as is", without warranty of any kind, express or
  implied, including but not limited to the warranties of merchantability,
  fitness for a particular purpose and noninfringement. In no event shall the
  authors or copyright holders be liable for any claim, damages or other
  liability, whether in an action of contract, tort or otherwise, arising from,
  out of or in connection with the Software or the use or other dealings in the
  Software.
```
