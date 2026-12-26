//! Which process of this PC is at the other end of a connection to one of dummyPlane's own local servers. Windows alone:
//! elsewhere nobody is named.

use std::net::SocketAddr;

/// The TCP table of one address family, as the u32 words of the system's own layout.
#[cfg(windows)]
fn tcp_table(family: u32) -> Option<Vec<u32>> {
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        GetExtendedTcpTable, TCP_TABLE_OWNER_PID_ALL,
    };
    const INSUFFICIENT: u32 = 122;
    let mut size: u32 = 0;
    for _ in 0..6 {
        let words = (size as usize).div_ceil(4) + 1024;
        let mut buf = vec![0u32; words];
        let mut bytes = (words * 4) as u32;
        let r = unsafe {
            GetExtendedTcpTable(
                buf.as_mut_ptr().cast(),
                &mut bytes,
                0,
                family,
                TCP_TABLE_OWNER_PID_ALL,
                0,
            )
        };
        match r {
            0 => return Some(buf),
            INSUFFICIENT => size = bytes + 4096,
            _ => return None,
        }
    }
    None
}

/// The process that owns the peer end of a connection to the local server at `port`: the row of the TCP table whose
/// local side is the peer's address and port and whose remote side is the server's port.
#[cfg(windows)]
pub fn owner_pid(peer: SocketAddr, port: u16) -> Option<u32> {
    use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        MIB_TCP6ROW_OWNER_PID, MIB_TCPROW_OWNER_PID,
    };
    use windows_sys::Win32::Networking::WinSock::{AF_INET, AF_INET6};
    let port_of = |dw: u32| u16::from_be((dw & 0xffff) as u16);
    match peer.ip() {
        IpAddr::V4(ip) => {
            let table = tcp_table(AF_INET as u32)?;
            let n = table[0] as usize;
            let row_words = std::mem::size_of::<MIB_TCPROW_OWNER_PID>() / 4;
            let base = table.as_ptr().wrapping_add(1) as *const MIB_TCPROW_OWNER_PID;
            for i in 0..n.min((table.len() - 1) / row_words) {
                let row = unsafe { base.add(i).read_unaligned() };
                if Ipv4Addr::from(row.dwLocalAddr.to_ne_bytes()) == ip
                    && port_of(row.dwLocalPort) == peer.port()
                    && port_of(row.dwRemotePort) == port
                    && row.dwOwningPid != 0
                {
                    return Some(row.dwOwningPid);
                }
            }
            None
        }
        IpAddr::V6(ip) => {
            let table = tcp_table(AF_INET6 as u32)?;
            let n = table[0] as usize;
            let row_words = std::mem::size_of::<MIB_TCP6ROW_OWNER_PID>() / 4;
            let base = table.as_ptr().wrapping_add(1) as *const MIB_TCP6ROW_OWNER_PID;
            for i in 0..n.min((table.len() - 1) / row_words) {
                let row = unsafe { base.add(i).read_unaligned() };
                if Ipv6Addr::from(row.ucLocalAddr) == ip
                    && port_of(row.dwLocalPort) == peer.port()
                    && port_of(row.dwRemotePort) == port
                    && row.dwOwningPid != 0
                {
                    return Some(row.dwOwningPid);
                }
            }
            None
        }
    }
}

#[cfg(not(windows))]
pub fn owner_pid(_peer: SocketAddr, _port: u16) -> Option<u32> {
    None
}

/// `owner_pid`, asked twice: the table can lag behind a connection that was just made.
pub fn owner_soon(peer: SocketAddr, port: u16) -> Option<u32> {
    owner_pid(peer, port).or_else(|| {
        std::thread::sleep(std::time::Duration::from_millis(25));
        owner_pid(peer, port)
    })
}

#[cfg(all(test, windows))]
mod tests {
    use std::net::{TcpListener, TcpStream};

    use super::*;

    #[test]
    fn the_owner_of_a_local_connection_is_found_in_the_tcp_table() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        let client = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let (_server_side, peer) = l.accept().unwrap();
        assert_eq!(client.local_addr().unwrap(), peer);
        assert_eq!(owner_pid(peer, port), Some(std::process::id()));
        assert_eq!(
            owner_pid(peer, port.wrapping_add(1)),
            None,
            "another server's port: not this connection"
        );

        // The same through IPv6, where this PC has it.
        if let Ok(l6) = TcpListener::bind("[::1]:0") {
            let port6 = l6.local_addr().unwrap().port();
            let c6 = TcpStream::connect(("::1", port6)).unwrap();
            let (_s6, peer6) = l6.accept().unwrap();
            assert_eq!(c6.local_addr().unwrap(), peer6);
            assert_eq!(owner_pid(peer6, port6), Some(std::process::id()));
        }
    }
}
