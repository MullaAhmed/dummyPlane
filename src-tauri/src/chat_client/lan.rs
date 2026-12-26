//! This PC on its local network, for web access over Wi-Fi: the one address to answer on, and which network it is, so
//! that a laptop opened on another one does not answer there before the person says so.

use std::net::Ipv4Addr;

/// The PC's place on the network it is on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Lan {
    pub ip: Ipv4Addr,
    /// The network, by its router's hardware address: two homes have the same 192.168.1.x, not the same router. None
    /// when it could not be learned, always so but on Windows.
    pub network: Option<String>,
}

/// What becomes of the server on the local network, as the network stands now.
#[derive(Debug, PartialEq, Eq)]
pub enum Stand {
    Keep,
    /// Answer on the address of now.
    Open,
    NoNetwork,
    /// Not the network the person allowed.
    OtherNetwork,
}

/// `open`: the address answered on. `allowed`: the network the person turned it on for.
pub fn stand(open: Option<Ipv4Addr>, now: Option<&Lan>, allowed: Option<&str>) -> Stand {
    let Some(now) = now else {
        return Stand::NoNetwork;
    };
    let same = open == Some(now.ip);
    match now.network.as_deref() {
        Some(network) if allowed == Some(network) => {
            if same {
                Stand::Keep
            } else {
                Stand::Open
            }
        }
        // The router did not say who it is: what is open on this address stays, nothing new is opened.
        None if same => Stand::Keep,
        _ => Stand::OtherNetwork,
    }
}

/// An adapter's address, as the system lists it.
#[cfg(any(windows, test))]
#[derive(Debug, Clone)]
struct Found {
    ip: Ipv4Addr,
    gateway: Option<Ipv4Addr>,
    /// A cable's or a Wi-Fi's: no VPN nor tunnel.
    wired_or_wifi: bool,
    name: String,
    metric: u32,
}

/// The switches virtual machines and WSL live behind: nobody else is on them.
#[cfg(any(windows, test))]
const VIRTUAL: [&str; 5] = [
    "vEthernet (Default Switch)",
    "vEthernet (WSL",
    "vEthernet (nat)",
    "VirtualBox",
    "VMware",
];

/// The adapter to answer on: with a router, on a private address (never one the internet reaches), the one the system
/// itself prefers.
#[cfg(any(windows, test))]
fn pick(found: Vec<Found>) -> Option<Found> {
    found
        .into_iter()
        .filter(|f| f.wired_or_wifi && f.gateway.is_some() && f.ip.is_private())
        .filter(|f| !VIRTUAL.iter().any(|v| f.name.starts_with(v)))
        .min_by_key(|f| f.metric)
}

#[cfg(windows)]
pub fn current() -> Option<Lan> {
    let found = pick(windows_adapters::all())?;
    let network = windows_adapters::hardware_address(found.gateway?, found.ip);
    Some(Lan {
        ip: found.ip,
        network,
    })
}

/// The address the system would call the internet from: a UDP socket's `connect` sends nothing.
#[cfg(not(windows))]
pub fn current() -> Option<Lan> {
    let socket = std::net::UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(192, 0, 2, 1), 9)).ok()?;
    match socket.local_addr().ok()?.ip() {
        std::net::IpAddr::V4(ip) if ip.is_private() => Some(Lan { ip, network: None }),
        _ => None,
    }
}

#[cfg(windows)]
mod windows_adapters {
    use super::Found;
    use std::net::Ipv4Addr;
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        GAA_FLAG_INCLUDE_GATEWAYS, GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_DNS_SERVER,
        GAA_FLAG_SKIP_MULTICAST, GetAdaptersAddresses, IP_ADAPTER_ADDRESSES_LH, SendARP,
    };
    use windows_sys::Win32::NetworkManagement::Ndis::IfOperStatusUp;
    use windows_sys::Win32::Networking::WinSock::{AF_INET, SOCKADDR_IN, SOCKET_ADDRESS};

    const ETHERNET: u32 = 6;
    const WIFI: u32 = 71;

    /// SAFETY: `address` is one Windows filled in, valid while its buffer is.
    unsafe fn ipv4(address: &SOCKET_ADDRESS) -> Option<Ipv4Addr> {
        let at = address.lpSockaddr;
        if at.is_null() || unsafe { (*at).sa_family } != AF_INET {
            return None;
        }
        let raw = unsafe { (*at.cast::<SOCKADDR_IN>()).sin_addr.S_un.S_addr };
        Some(Ipv4Addr::from(raw.to_ne_bytes()))
    }

    pub fn all() -> Vec<Found> {
        let flags = GAA_FLAG_INCLUDE_GATEWAYS
            | GAA_FLAG_SKIP_ANYCAST
            | GAA_FLAG_SKIP_MULTICAST
            | GAA_FLAG_SKIP_DNS_SERVER;
        let mut size: u32 = 32 * 1024;
        // u64s: the list's structures are aligned to 8.
        let mut buffer: Vec<u64> = Vec::new();
        let mut answer = u32::MAX;
        // Longer than thought: it says how long, and may have grown since.
        for _ in 0..3 {
            buffer = vec![0; (size as usize).div_ceil(8)];
            // SAFETY: the buffer is `size` bytes long and lives past the call.
            answer = unsafe {
                GetAdaptersAddresses(
                    u32::from(AF_INET),
                    flags,
                    std::ptr::null(),
                    buffer.as_mut_ptr().cast(),
                    &mut size,
                )
            };
            if answer == 0 {
                break;
            }
        }
        let mut found = Vec::new();
        if answer != 0 {
            return found;
        }
        let mut next: *const IP_ADAPTER_ADDRESSES_LH = buffer.as_ptr().cast();
        // SAFETY: a list Windows made in `buffer`, which outlives the walk; each pointer is null or in it.
        while let Some(adapter) = unsafe { next.as_ref() } {
            next = adapter.Next;
            if adapter.OperStatus != IfOperStatusUp {
                continue;
            }
            let mut gateway = None;
            let mut at = adapter.FirstGatewayAddress;
            while let Some(one) = unsafe { at.as_ref() } {
                gateway = gateway.or(unsafe { ipv4(&one.Address) });
                at = one.Next;
            }
            let name = unsafe { wide(adapter.FriendlyName) };
            let mut at = adapter.FirstUnicastAddress;
            while let Some(one) = unsafe { at.as_ref() } {
                if let Some(ip) = unsafe { ipv4(&one.Address) } {
                    found.push(Found {
                        ip,
                        gateway,
                        wired_or_wifi: matches!(adapter.IfType, ETHERNET | WIFI),
                        name: name.clone(),
                        metric: adapter.Ipv4Metric,
                    });
                }
                at = one.Next;
            }
        }
        found
    }

    /// SAFETY: `text` is null or a wide string that ends.
    unsafe fn wide(text: *const u16) -> String {
        if text.is_null() {
            return String::new();
        }
        let mut long = 0;
        while unsafe { *text.add(long) } != 0 {
            long += 1;
        }
        String::from_utf16_lossy(unsafe { std::slice::from_raw_parts(text, long) })
    }

    /// The hardware address of `of`, a machine of the network `from` is on.
    pub fn hardware_address(of: Ipv4Addr, from: Ipv4Addr) -> Option<String> {
        let mut address = [0u8; 8];
        let mut long = address.len() as u32;
        // SAFETY: `address` holds `long` bytes.
        let answer = unsafe {
            SendARP(
                u32::from_ne_bytes(of.octets()),
                u32::from_ne_bytes(from.octets()),
                address.as_mut_ptr().cast(),
                &mut long,
            )
        };
        let known = address.get(..long as usize)?;
        (answer == 0 && known.iter().any(|b| *b != 0))
            .then(|| known.iter().map(|b| format!("{b:02x}")).collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn found(ip: [u8; 4], name: &str, metric: u32) -> Found {
        Found {
            ip: ip.into(),
            gateway: Some(Ipv4Addr::new(192, 168, 1, 1)),
            wired_or_wifi: true,
            name: name.into(),
            metric,
        }
    }

    #[test]
    fn it_answers_on_the_real_network_s_private_address_alone() {
        let wifi = found([192, 168, 1, 20], "Wi-Fi", 40);
        let all = vec![
            // Reached from the internet.
            found([8, 8, 4, 4], "Ethernet", 1),
            found([169, 254, 3, 3], "Ethernet 2", 1),
            found([100, 101, 1, 1], "Tailscale", 1),
            found([172, 28, 0, 1], "vEthernet (WSL (Hyper-V firewall))", 1),
            Found {
                gateway: None,
                ..found([192, 168, 56, 1], "Ethernet 3", 1)
            },
            Found {
                wired_or_wifi: false,
                ..found([10, 8, 0, 2], "Work VPN", 1)
            },
            found([192, 168, 1, 21], "Ethernet 4", 60),
            wifi.clone(),
        ];
        assert_eq!(pick(all).unwrap().ip, wifi.ip);
        assert!(pick(Vec::new()).is_none());
        // A switch that carries the PC's own network is one.
        assert!(pick(vec![found([192, 168, 1, 9], "vEthernet (External)", 1)]).is_some());
    }

    #[test]
    fn another_network_closes_it_and_the_allowed_one_opens_it_again() {
        let ip = Ipv4Addr::new(192, 168, 1, 20);
        let at = |network: Option<&str>| {
            Some(Lan {
                ip,
                network: network.map(str::to_string),
            })
        };
        let home = at(Some("home"));
        assert_eq!(stand(None, None, Some("home")), Stand::NoNetwork);
        assert_eq!(stand(None, home.as_ref(), Some("home")), Stand::Open);
        assert_eq!(stand(Some(ip), home.as_ref(), Some("home")), Stand::Keep);
        // A new lease.
        let before = Some(Ipv4Addr::new(192, 168, 1, 7));
        assert_eq!(stand(before, home.as_ref(), Some("home")), Stand::Open);
        // The same address on another network.
        let cafe = at(Some("cafe"));
        assert_eq!(
            stand(Some(ip), cafe.as_ref(), Some("home")),
            Stand::OtherNetwork
        );
        assert_eq!(stand(None, cafe.as_ref(), None), Stand::OtherNetwork);
        // Not known: what is open stays, nothing opens by itself.
        let unknown = at(None);
        assert_eq!(stand(Some(ip), unknown.as_ref(), None), Stand::Keep);
        assert_eq!(
            stand(None, unknown.as_ref(), Some("home")),
            Stand::OtherNetwork
        );
    }

    /// Not a test: what this PC would answer on. Opens no port.
    #[test]
    #[ignore]
    fn here() {
        let lan = current();
        eprintln!(
            "found: {}, its network known: {}",
            lan.is_some(),
            lan.is_some_and(|l| l.network.is_some())
        );
    }
}
