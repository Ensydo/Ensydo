//! Client addresses and trusted networks: a port of the network part of
//! `apps/server/src/limits.ts` (`parseNetworks`, `PRIVATE_NETWORKS`, `inNetworks`, `limitKey`,
//! `wideKey`, `clientIp`, `proxyOnly`'s loopback). Rate limits count per client address, and
//! `X-Forwarded-For` is only believed from a trusted proxy.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// A set of networks (Node's `BlockList` of subnets).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Networks(Vec<(IpAddr, u8)>);

fn ip(text: &str) -> Option<IpAddr> {
    text.parse().ok()
}

/// The address with an IPv4-mapped IPv6 form (`::ffff:1.2.3.4`) as IPv4, and a zone dropped.
fn normal(text: &str) -> Option<IpAddr> {
    let addr = text.split('%').next().unwrap_or(text);
    match ip(addr)? {
        IpAddr::V6(v6) => Some(v6.to_ipv4_mapped().map_or(IpAddr::V6(v6), IpAddr::V4)),
        v4 => Some(v4),
    }
}

fn in_subnet(addr: IpAddr, net: IpAddr, prefix: u8) -> bool {
    match (addr, net) {
        (IpAddr::V4(a), IpAddr::V4(n)) => {
            let mask = u32::MAX.checked_shl(32 - u32::from(prefix)).unwrap_or(0);
            u32::from(a) & mask == u32::from(n) & mask
        }
        (IpAddr::V6(a), IpAddr::V6(n)) => {
            let mask = u128::MAX.checked_shl(128 - u32::from(prefix)).unwrap_or(0);
            u128::from(a) & mask == u128::from(n) & mask
        }
        _ => false,
    }
}

impl Networks {
    /// From `(address, prefix)` pairs that are known to be valid.
    fn of(list: &[(IpAddr, u8)]) -> Self {
        Self(list.to_vec())
    }

    /// TRUSTED_PROXIES: addresses and networks (`10.0.0.2`, `172.16.0.0/12`, `fd00::/8`),
    /// separated by commas or spaces: `parseNetworks`.
    ///
    /// # Errors
    /// Anything else, with TS's message (`not an address or network: <entry>`).
    pub fn parse(value: &str) -> Result<Self, String> {
        let mut list = Vec::new();
        for entry in value
            .split(|c: char| c == ',' || c.is_whitespace())
            .filter(|e| !e.is_empty())
        {
            let refused = || format!("not an address or network: {entry}");
            let mut parts = entry.split('/');
            let addr = ip(parts.next().unwrap_or("")).ok_or_else(refused)?;
            let max: u8 = if addr.is_ipv4() { 32 } else { 128 };
            let prefix = match parts.next() {
                None => max,
                Some(bits) if bits.bytes().all(|b| b.is_ascii_digit()) => {
                    // `Number('')` is 0, as TS reads `10.0.0.0/`.
                    if bits.is_empty() {
                        0
                    } else {
                        bits.parse().map_err(|_| refused())?
                    }
                }
                Some(_) => return Err(refused()),
            };
            // TS splits on every '/' and reads only the first two parts.
            if prefix > max {
                return Err(refused());
            }
            list.push((addr, prefix));
        }
        Ok(Self(list))
    }

    /// Private and local addresses, the proxies trusted when TRUSTED_PROXIES isn't set:
    /// `PRIVATE_NETWORKS`.
    #[must_use]
    pub fn private() -> Self {
        Self::of(&[
            (IpAddr::V4(Ipv4Addr::new(127, 0, 0, 0)), 8),
            (IpAddr::V4(Ipv4Addr::new(10, 0, 0, 0)), 8),
            (IpAddr::V4(Ipv4Addr::new(172, 16, 0, 0)), 12),
            (IpAddr::V4(Ipv4Addr::new(192, 168, 0, 0)), 16),
            (IpAddr::V4(Ipv4Addr::new(169, 254, 0, 0)), 16),
            (IpAddr::V6(Ipv6Addr::LOCALHOST), 128),
            (IpAddr::V6(Ipv6Addr::new(0xfc00, 0, 0, 0, 0, 0, 0, 0)), 7),
            (IpAddr::V6(Ipv6Addr::new(0xfe80, 0, 0, 0, 0, 0, 0, 0)), 10),
        ])
    }

    /// This host: allowed with PROXY_ONLY too (`LOOPBACK`).
    #[must_use]
    pub fn loopback() -> Self {
        Self::of(&[
            (IpAddr::V4(Ipv4Addr::new(127, 0, 0, 0)), 8),
            (IpAddr::V6(Ipv6Addr::LOCALHOST), 128),
        ])
    }

    /// Whether `ip` (IPv4 also mapped into IPv6) is in the set: `inNetworks`.
    #[must_use]
    pub fn contains(&self, text: &str) -> bool {
        normal(text).is_some_and(|addr| self.0.iter().any(|&(net, p)| in_subnet(addr, net, p)))
    }
}

/// The key a rate limit counts an address under: an IPv6 address by its /64, IPv4 (also
/// mapped) as it is: `limitKey`.
#[must_use]
pub fn limit_key(text: &str) -> String {
    match normal(text) {
        Some(IpAddr::V4(v4)) if text.contains('.') => v4.to_string(),
        // An IPv4-mapped address written in hex (`::ffff:102:304`): TS takes it as IPv6.
        Some(IpAddr::V4(_)) => "0:0:0:0::/64".to_owned(),
        Some(IpAddr::V6(v6)) => {
            let s = v6.segments();
            format!(
                "{:x}:{:x}:{:x}:{:x}::/64",
                s.first().copied().unwrap_or(0),
                s.get(1).copied().unwrap_or(0),
                s.get(2).copied().unwrap_or(0),
                s.get(3).copied().unwrap_or(0)
            )
        }
        _ => text.to_owned(),
    }
}

/// How many /64s of one /48 together get one /64's limit times this: `WIDE_FACTOR`.
pub const WIDE_FACTOR: u32 = 8;

/// The /48 an IPv6 limit key (`a:b:c:d::/64`) is in, as a key: `wideKey`.
#[must_use]
pub fn wide_key(key: &str) -> Option<String> {
    let groups = key.strip_suffix("::/64")?;
    let parts: Vec<&str> = groups.split(':').collect();
    let hex = |g: &&str| {
        (1..=4).contains(&g.len()) && g.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    };
    (parts.len() == 4 && parts.iter().all(hex))
        .then(|| format!("{}::/48", parts.get(..3).unwrap_or_default().join(":")))
}

/// The client's address as a rate-limit key: `clientIp`. `X-Forwarded-For` counts only from a
/// trusted proxy: then the client is the nearest address in it that isn't a trusted proxy too.
#[must_use]
pub fn client_ip(
    peer: Option<&str>,
    forwarded: Option<&str>,
    trusted: &Networks,
) -> Option<String> {
    if let Some(peer) = peer
        && !trusted.contains(peer)
    {
        return Some(limit_key(peer));
    }
    let hops: Vec<&str> = forwarded
        .unwrap_or("")
        .split(',')
        .map(str::trim)
        .filter(|s| ip(s).is_some())
        .collect();
    if let Some(hop) = hops.iter().rev().find(|h| !trusted.contains(h)) {
        return Some(limit_key(hop));
    }
    hops.first().copied().or(peer).map(limit_key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_networks() {
        let n = Networks::parse("10.0.0.2, 172.16.0.0/12 fd00::/8").unwrap();
        assert!(n.contains("10.0.0.2"));
        assert!(!n.contains("10.0.0.3"));
        assert!(n.contains("172.31.255.1"));
        assert!(n.contains("::ffff:172.16.0.9"));
        assert!(n.contains("fd12::1"));
        assert!(!n.contains("fe80::1"));
        assert_eq!(
            Networks::parse("10.0.0.0/33").unwrap_err(),
            "not an address or network: 10.0.0.0/33"
        );
        assert!(Networks::parse("example.com").is_err());
        assert!(Networks::parse("10.0.0.0/x").is_err());
    }

    #[test]
    fn limit_keys() {
        assert_eq!(limit_key("1.2.3.4"), "1.2.3.4");
        assert_eq!(limit_key("::ffff:1.2.3.4"), "1.2.3.4");
        assert_eq!(limit_key("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2::/64");
        assert_eq!(limit_key("2001:db8::1"), "2001:db8:0:0::/64");
        assert_eq!(
            wide_key("2001:db8:1:2::/64").as_deref(),
            Some("2001:db8:1::/48")
        );
        assert_eq!(wide_key("1.2.3.4"), None);
    }

    #[test]
    fn client_addresses() {
        let private = Networks::private();
        // A peer that isn't a proxy: its own address, whatever it claims.
        assert_eq!(
            client_ip(Some("8.8.8.8"), Some("1.1.1.1"), &private).as_deref(),
            Some("8.8.8.8")
        );
        // From a proxy: the nearest untrusted hop.
        assert_eq!(
            client_ip(
                Some("10.0.0.1"),
                Some("1.1.1.1, 9.9.9.9, 10.0.0.5"),
                &private
            )
            .as_deref(),
            Some("9.9.9.9")
        );
        // Only trusted hops: the first.
        assert_eq!(
            client_ip(Some("10.0.0.1"), Some("10.0.0.7"), &private).as_deref(),
            Some("10.0.0.7")
        );
        assert_eq!(
            client_ip(Some("10.0.0.1"), None, &private).as_deref(),
            Some("10.0.0.1")
        );
        assert_eq!(client_ip(None, None, &private), None);
    }
}
