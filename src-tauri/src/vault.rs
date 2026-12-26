//! Secrets kept by Windows, in its Credential Manager, for this user: never in the database, a file, a log or the page.
//! Any program of the same user can ask Windows for them.

pub use kept::{delete, read, write};

#[cfg(windows)]
mod kept {
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::{ERROR_NOT_FOUND, GetLastError};
    use windows_sys::Win32::Security::Credentials::{
        CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree,
        CredReadW, CredWriteW,
    };

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn write(name: &str, secret: &[u8]) -> Result<(), String> {
        let mut target = wide(name);
        let mut user = wide("dummyPlane");
        let credential = CREDENTIALW {
            Flags: 0,
            Type: CRED_TYPE_GENERIC,
            TargetName: target.as_mut_ptr(),
            Comment: null_mut(),
            LastWritten: unsafe { std::mem::zeroed() },
            CredentialBlobSize: u32::try_from(secret.len()).map_err(|_| "too long".to_string())?,
            CredentialBlob: secret.as_ptr().cast_mut(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            AttributeCount: 0,
            Attributes: null_mut(),
            TargetAlias: null_mut(),
            UserName: user.as_mut_ptr(),
        };
        // SAFETY: every pointer lives until the call returns; Windows copies what it keeps.
        if unsafe { CredWriteW(&credential, 0) } == 0 {
            return Err(format!("Windows did not keep it (error {})", unsafe {
                GetLastError()
            }));
        }
        Ok(())
    }

    /// None when there is none; an error when Windows does not say, which is not the same.
    pub fn read(name: &str) -> Result<Option<Vec<u8>>, String> {
        let target = wide(name);
        let mut found: *mut CREDENTIALW = null_mut();
        // SAFETY: `found` is freed with CredFree once its blob is copied.
        if unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut found) } == 0
            || found.is_null()
        {
            return match unsafe { GetLastError() } {
                ERROR_NOT_FOUND => Ok(None),
                error => Err(format!("Windows did not give it back (error {error})")),
            };
        }
        let blob = unsafe {
            let credential = &*found;
            if credential.CredentialBlob.is_null() {
                Vec::new()
            } else {
                std::slice::from_raw_parts(
                    credential.CredentialBlob,
                    credential.CredentialBlobSize as usize,
                )
                .to_vec()
            }
        };
        unsafe { CredFree(found.cast()) };
        Ok(Some(blob))
    }

    pub fn delete(name: &str) -> Result<(), String> {
        let target = wide(name);
        // SAFETY: a plain call on a string that outlives it.
        if unsafe { CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) } == 0 {
            let error = unsafe { GetLastError() };
            if error != ERROR_NOT_FOUND {
                return Err(format!("Windows did not forget it (error {error})"));
            }
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod kept {
    pub fn write(_: &str, _: &[u8]) -> Result<(), String> {
        Err("Only on Windows for now".into())
    }
    pub fn read(_: &str) -> Result<Option<Vec<u8>>, String> {
        Ok(None)
    }
    pub fn delete(_: &str) -> Result<(), String> {
        Ok(())
    }
}
