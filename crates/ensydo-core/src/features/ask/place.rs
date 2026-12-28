//! Where Ask's model runs, as the web's `lib/ai/providers.ts` and `setting.ts`: never on an Ensydo
//! server. A place is a provider at an address's origin (scheme, host and port); keys and consents
//! are kept per place.

use std::collections::BTreeSet;
use std::net::Ipv4Addr;

use serde::{Deserialize, Serialize};
use url::{Host, Url};

/// Who runs the model (`ProviderId`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    /// Anthropic's API, with the person's own key.
    Anthropic,
    /// OpenAI's.
    OpenAi,
    /// Mistral's.
    Mistral,
    /// Ollama on a computer of the person's own.
    Ollama,
    /// LM Studio on one.
    LmStudio,
    /// Any other server that speaks OpenAI's chat completions.
    Other,
}

impl Provider {
    /// Its name in a place's key, as it's written on the boundary.
    #[must_use]
    pub fn id(self) -> &'static str {
        match self {
            Self::Anthropic => "anthropic",
            Self::OpenAi => "openai",
            Self::Mistral => "mistral",
            Self::Ollama => "ollama",
            Self::LmStudio => "lmstudio",
            Self::Other => "other",
        }
    }

    /// The address of a cloud API, which can't be changed.
    fn fixed(self) -> Option<&'static str> {
        match self {
            Self::Anthropic => Some("https://api.anthropic.com"),
            Self::OpenAi => Some("https://api.openai.com/v1"),
            Self::Mistral => Some("https://api.mistral.ai/v1"),
            Self::Ollama | Self::LmStudio | Self::Other => None,
        }
    }

    /// Whether it does nothing without a key.
    #[must_use]
    pub fn needs_key(self) -> bool {
        self.fixed().is_some()
    }

    /// Whether tasks sent to it leave the person's own computers (the full consent).
    #[must_use]
    pub fn cloud(self) -> bool {
        !matches!(self, Self::Ollama | Self::LmStudio)
    }
}

/// The model picked in Settings › Assist, on this device (`ModelChoice`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    /// Who runs it.
    pub provider: Provider,
    /// The API's address, as typed (a cloud provider's own is used whatever stands here).
    pub base: String,
    /// The model's id.
    pub model: String,
}

/// An address that was read: requests are made from this one only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Place {
    /// Who runs the model there.
    pub provider: Provider,
    /// The address without a trailing `/`, normalised.
    pub base: String,
    origin: String,
    host: String,
    home: Home,
}

impl Place {
    /// Reads `base` as `provider`'s address: http or https with a host, no name or password, no
    /// `?` or `#`, and plain http to no public IP address (what a name stands for only the shell
    /// can look up, and it refuses the same). `None` when it isn't one.
    #[must_use]
    pub fn read(provider: Provider, base: &str) -> Option<Self> {
        let url = Url::parse(provider.fixed().unwrap_or(base).trim()).ok()?;
        let plain = matches!(url.scheme(), "https" | "http")
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none();
        if !plain {
            return None;
        }
        let name = url.host_str()?;
        let host = url
            .port()
            .map_or_else(|| name.to_owned(), |port| format!("{name}:{port}"));
        if url.scheme() == "http" && public(&url.host()?) {
            return None;
        }
        let https = url.scheme() == "https";
        let home = match url.host()? {
            Host::Domain(d) if d.trim_end_matches('.') == "localhost" => Home::This,
            Host::Ipv4(ip) if ip.is_loopback() => Home::This,
            Host::Ipv6(ip) if ip.is_loopback() => Home::This,
            // The shell sends plain http to a name only when it stands for the own network.
            Host::Domain(_) if https => Home::Elsewhere,
            ip if public(&ip) => Home::Elsewhere,
            _ => Home::Network,
        };
        Some(Self {
            provider,
            base: url.as_str().trim_end_matches('/').to_owned(),
            origin: url.origin().ascii_serialization(),
            host,
            home,
        })
    }

    /// What keys and consents are kept under (`consentKey`).
    #[must_use]
    pub fn key(&self) -> String {
        format!("{} {}", self.provider.id(), self.origin)
    }

    /// The place as the consent names it.
    #[must_use]
    pub fn named(&self) -> Named {
        Named {
            provider: self.provider,
            base: self.base.clone(),
            host: self.host.clone(),
            home: (!self.provider.cloud()).then_some(self.home),
        }
    }
}

/// Whether `host` is an IP address on the internet, not of this device or its own network
/// (`privateHost`).
fn public(host: &Host<&str>) -> bool {
    let v4 = |ip: Ipv4Addr| {
        let [a, b, ..] = ip.octets();
        let shared = a == 100 && (64..128).contains(&b);
        !(ip.is_loopback() || ip.is_private() || ip.is_link_local() || shared)
    };
    match *host {
        Host::Domain(_) => false,
        Host::Ipv4(ip) => v4(ip),
        Host::Ipv6(ip) => match ip.to_ipv4_mapped() {
            Some(ip) => v4(ip),
            None => !(ip.is_loopback() || ip.is_unique_local() || ip.is_unicast_link_local()),
        },
    }
}

/// A place in the person's words.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Named {
    /// Who runs the model.
    pub provider: Provider,
    /// The address, to agree to with [`super::Event::Agree`].
    pub base: String,
    /// Its host, with the port when it's not the usual one.
    pub host: String,
    /// Where the person's own model server is; none: someone else's (the full consent).
    pub home: Option<Home>,
}

/// Where a model server of the person's own is, as far as its address tells.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Home {
    /// This device itself.
    This,
    /// Another computer on their network.
    Network,
    /// A public address, or a name over https, which can stand for any: the consent only names it.
    Elsewhere,
}

/// That this device may send to a place (`Consent`).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Consent {
    /// When it was last given (ms).
    pub at: i64,
    /// The shared lists it was told go along, by id.
    pub shared: BTreeSet<String>,
}

/// Whether a request with the shared lists `shared` needs asking first (`needsConsent`).
#[must_use]
pub fn needs_consent<'a>(
    given: Option<&Consent>,
    mut shared: impl Iterator<Item = &'a str>,
) -> bool {
    given.is_none_or(|given| shared.any(|id| !given.shared.contains(id)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_place_is_the_provider_and_the_origin() {
        let key = |p, base: &str| Place::read(p, base).unwrap().key();
        let home = key(Provider::Ollama, "http://10.0.0.5:11434/v1");
        assert_eq!(home, "ollama http://10.0.0.5:11434");
        assert_eq!(key(Provider::Ollama, " HTTP://10.0.0.5:11434/ "), home);
        for other in [
            key(Provider::Ollama, "http://10.0.0.6:11434/v1"),
            key(Provider::Ollama, "http://10.0.0.5:1234/v1"),
            key(Provider::Ollama, "https://10.0.0.5:11434/v1"),
            key(Provider::Other, "http://10.0.0.5:11434/v1"),
        ] {
            assert_ne!(other, home);
        }
    }

    #[test]
    fn a_cloud_provider_is_only_ever_at_its_own_address() {
        let p = Place::read(Provider::OpenAi, "https://evil.example/v1").unwrap();
        assert_eq!(p.base, "https://api.openai.com/v1");
        assert_eq!(p.key(), "openai https://api.openai.com");
        assert_eq!(p.named().home, None);
    }

    #[test]
    fn only_a_plain_web_address_is_one() {
        for bad in [
            "",
            "localhost:11434",
            "10.0.0.5",
            "ftp://10.0.0.5/v1",
            "file:///etc/passwd",
            "http://user:pass@10.0.0.5/v1",
            "http://api.example.com@10.0.0.5/v1",
            "http://10.0.0.5/v1?to=x",
            "http://10.0.0.5/v1#x",
            // Plain http over the internet.
            "http://93.184.216.34/v1",
            "http://100.63.0.1/v1",
            "http://[2606:2800:220:1::1]/v1",
            "http://[::ffff:93.184.216.34]/v1",
        ] {
            assert_eq!(Place::read(Provider::Other, bad), None, "{bad}");
        }
    }

    #[test]
    fn plain_http_is_for_the_own_network_and_https_for_any() {
        for good in [
            "http://192.168.7.25:11434/v1",
            "http://172.31.0.1/v1",
            "http://100.100.1.2/v1",
            "http://169.254.1.1/v1",
            "http://[fd00::5]:11434/v1",
            "http://[fe80::5]/v1",
            "http://[::ffff:10.0.0.5]/v1",
            "http://models.lan/v1",
            "https://93.184.216.34/v1",
        ] {
            assert!(Place::read(Provider::Other, good).is_some(), "{good}");
        }
    }

    #[test]
    fn a_home_computer_is_this_one_or_another() {
        let home = |base: &str| Place::read(Provider::Ollama, base).unwrap().named().home;
        for here in [
            "http://localhost:11434/v1",
            "http://127.0.0.1:11434/v1",
            "http://[::1]:11434/v1",
        ] {
            assert_eq!(home(here), Some(Home::This), "{here}");
        }
        for network in [
            "http://localhost.example:11434",
            "http://10.0.0.5:11434/v1",
            "https://10.0.0.5/v1",
            "https://[fd00::5]/v1",
        ] {
            assert_eq!(home(network), Some(Home::Network), "{network}");
        }
    }

    #[test]
    fn a_public_address_or_a_name_over_https_is_not_called_the_own_network() {
        for base in [
            "https://93.184.216.34/v1",
            "https://[2606:2800:220:1::1]/v1",
            "https://models.example.com/v1",
        ] {
            let named = Place::read(Provider::Ollama, base).unwrap().named();
            assert_eq!(named.home, Some(Home::Elsewhere), "{base}");
        }
    }

    #[test]
    fn a_shared_list_not_named_before_is_asked_about() {
        let given = Consent {
            at: 1,
            shared: BTreeSet::from(["a".to_owned()]),
        };
        assert!(needs_consent(None, [].into_iter()));
        assert!(!needs_consent(Some(&given), [].into_iter()));
        assert!(!needs_consent(Some(&given), ["a"].into_iter()));
        assert!(needs_consent(Some(&given), ["a", "b"].into_iter()));
    }
}
