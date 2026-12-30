# Third-party notices

## The chat engine and the Chat view (MIT)

dummyPlane's engine is a separate program, downloaded from its own release. Its Chat view is built from that program's
source (the tag pinned in `t3/lock.json`), changed by dummyPlane and shown under dummyPlane's own name and brand. The
README of dummyPlane names it, under "License and credits". dummyPlane is not affiliated with, endorsed by or maintained by
its makers.

The parts of that source the Chat view is built from (copied by `t3/sync.mjs`): `apps/web`, `packages/client-runtime`,
`packages/contracts`, `packages/shared` and the workspace packages they use, listed in `t3/manifest.json`. The notices of
the packages they bundle are in the built client's `third-party-licenses.json`, which the client's own Settings ›
Open-source licences page shows.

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

## The background pictures

The Fresco and Pagoda backgrounds (`src/assets/backgrounds`) were found online, as free downloads. dummyPlane did not make
them and claims no credit for them: they belong to their makers.

- Fresco: a photograph by Alvaro Bernal, from Unsplash (photo `IWxO0aUmPxs`), under the Unsplash License:
  https://unsplash.com/license
- Pagoda: its maker is not known to us.
