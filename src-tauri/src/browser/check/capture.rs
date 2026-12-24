// Windows.Graphics.Capture of the host window: every composed frame for `ms`, cropped, written raw (BGRA) with times.
use serde_json::{Value, json};
use std::io::Write;
use windows::{
    Graphics::{
        Capture::{Direct3D11CaptureFramePool, GraphicsCaptureItem},
        DirectX::{Direct3D11::IDirect3DDevice, DirectXPixelFormat},
    },
    Win32::{
        Foundation::HWND,
        Graphics::{Direct3D::D3D_DRIVER_TYPE_HARDWARE, Direct3D11::*, Dxgi::IDXGIDevice},
        System::{
            Com::{COINIT_MULTITHREADED, CoInitializeEx},
            WinRT::{
                Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess},
                Graphics::Capture::IGraphicsCaptureItemInterop,
            },
        },
    },
    core::Interface,
};

pub fn record(hwnd: HWND, ms: u64, crop: (i32, i32, i32, i32), out: &str) -> Result<Value, String> {
    let e = |x: windows::core::Error| format!("{x:?}");
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let mut device: Option<ID3D11Device> = None;
        let mut ctx: Option<ID3D11DeviceContext> = None;
        D3D11CreateDevice(
            None,
            D3D_DRIVER_TYPE_HARDWARE,
            Default::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            None,
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut ctx),
        )
        .map_err(e)?;
        let device = device.unwrap();
        let ctx = ctx.unwrap();
        let dxgi: IDXGIDevice = device.cast().map_err(e)?;
        let d3d: IDirect3DDevice = CreateDirect3D11DeviceFromDXGIDevice(&dxgi)
            .map_err(e)?
            .cast()
            .map_err(e)?;
        let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()
            .map_err(e)?;
        let item: GraphicsCaptureItem = interop.CreateForWindow(hwnd).map_err(e)?;
        let size = item.Size().map_err(e)?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            &d3d,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            3,
            size,
        )
        .map_err(e)?;
        let session = pool.CreateCaptureSession(&item).map_err(e)?;
        let _ = session.SetIsBorderRequired(false);
        let _ = session.SetIsCursorCaptureEnabled(false);
        session.StartCapture().map_err(e)?;
        let (cx, cy, mut cw, mut ch) = crop;
        if cw <= 0 || ch <= 0 {
            cw = size.Width - cx;
            ch = size.Height - cy;
        }
        let mut f = std::fs::File::create(format!("{out}.bin")).map_err(|x| x.to_string())?;
        let mut times = vec![];
        let start = super::qpc100();
        let end = start + ms as i64 * 10_000;
        let mut staging: Option<ID3D11Texture2D> = None;
        while super::qpc100() < end {
            let Ok(frame) = pool.TryGetNextFrame() else {
                std::thread::sleep(std::time::Duration::from_micros(500));
                continue;
            };
            let t = frame.SystemRelativeTime().map(|d| d.Duration).unwrap_or(0);
            let surf = frame.Surface().map_err(e)?;
            let access: IDirect3DDxgiInterfaceAccess = surf.cast().map_err(e)?;
            let tex: ID3D11Texture2D = access.GetInterface().map_err(e)?;
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            tex.GetDesc(&mut desc);
            if staging.is_none() {
                let mut d = desc;
                d.Usage = D3D11_USAGE_STAGING;
                d.BindFlags = 0;
                d.CPUAccessFlags = D3D11_CPU_ACCESS_READ.0 as u32;
                d.MiscFlags = 0;
                let mut st = None;
                device.CreateTexture2D(&d, None, Some(&mut st)).map_err(e)?;
                staging = st;
            }
            let st = staging.as_ref().unwrap();
            ctx.CopyResource(st, &tex);
            let mut map = D3D11_MAPPED_SUBRESOURCE::default();
            ctx.Map(st, 0, D3D11_MAP_READ, 0, Some(&mut map))
                .map_err(e)?;
            let w = cw.min(desc.Width as i32 - cx).max(0) as usize;
            let h = ch.min(desc.Height as i32 - cy).max(0) as usize;
            let mut buf = vec![0u8; cw as usize * ch as usize * 4];
            for row in 0..h {
                let src = (map.pData as *const u8)
                    .add((cy as usize + row) * map.RowPitch as usize + cx as usize * 4);
                let dst = row * cw as usize * 4;
                std::ptr::copy_nonoverlapping(src, buf.as_mut_ptr().add(dst), w * 4);
            }
            ctx.Unmap(st, 0);
            f.write_all(&buf).map_err(|x| x.to_string())?;
            times.push(t);
            let _ = frame.Close();
        }
        let _ = session.Close();
        let _ = pool.Close();
        Ok(
            json!({"ok": true, "frames": times.len(), "w": cw, "h": ch, "full": [size.Width, size.Height], "times": times, "start": start, "out": format!("{out}.bin")}),
        )
    }
}
