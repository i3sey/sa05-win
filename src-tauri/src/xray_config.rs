use std::collections::BTreeMap;
use std::net::IpAddr;

use serde_json::{json, Map, Value};

use crate::models::XrayHost;

#[derive(Debug, Clone)]
pub struct ValidatedXrayConfig {
    pub runtime_json: String,
    pub socks_port: u16,
}

#[derive(Debug, Clone)]
pub struct XrayPingConfig {
    pub runtime_json: String,
    pub probe_url: String,
    pub timeout_ms: u64,
}

/// Validates a strict JSON Xray configuration against the SA05 contract:
/// requires at least one `socks` inbound listening on loopback or `0.0.0.0`
/// with a valid port and `settings.udp == true`.
pub fn validate(raw: &str) -> Result<ValidatedXrayConfig, String> {
    let root: Value =
        serde_json::from_str(raw).map_err(|e| format!("JSON не разобран: {e}"))?;
    let inbounds = root
        .get("inbounds")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "Нет массива inbounds".to_string())?;

    for inbound in inbounds {
        let Some(obj) = inbound.as_object() else {
            continue;
        };
        if obj.get("protocol").and_then(|v| v.as_str()) != Some("socks") {
            continue;
        }
        let listen = obj
            .get("listen")
            .and_then(|v| v.as_str())
            .unwrap_or("127.0.0.1");
        if !matches!(listen, "127.0.0.1" | "localhost" | "0.0.0.0") {
            return Err("SOCKS inbound должен слушать 127.0.0.1, localhost или 0.0.0.0".into());
        }
        let port_u64 = obj
            .get("port")
            .and_then(|v| v.as_u64())
            .ok_or_else(|| "У SOCKS inbound некорректный port".to_string())?;
        if !(1..=65535).contains(&port_u64) {
            return Err("У SOCKS inbound некорректный port".into());
        }
        let udp_enabled = obj
            .get("settings")
            .and_then(|s| s.get("udp"))
            .and_then(|u| u.as_bool())
            .unwrap_or(false);
        if !udp_enabled {
            return Err("Для VPN нужен settings.udp=true у SOCKS inbound".into());
        }
        let pretty = serde_json::to_string_pretty(&root).map_err(|e| e.to_string())?;
        return Ok(ValidatedXrayConfig {
            runtime_json: pretty,
            socks_port: port_u64 as u16,
        });
    }

    Err("Нужен SOCKS inbound на 127.0.0.1, localhost или 0.0.0.0".into())
}

/// Strips external telemetry sections and configures warning-level runtime logging.
pub fn quiet_runtime(raw: &str) -> Result<String, String> {
    let mut root: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    if let Some(obj) = root.as_object_mut() {
        obj.remove("api");
        obj.remove("stats");
        obj.remove("metrics");
        let log_entry = obj
            .entry("log")
            .or_insert_with(|| Value::Object(Map::new()));
        if let Some(log_obj) = log_entry.as_object_mut() {
            log_obj.insert("loglevel".to_string(), Value::String("warning".to_string()));
            log_obj.insert("access".to_string(), Value::String("none".to_string()));
        }
    }
    serde_json::to_string_pretty(&root).map_err(|e| e.to_string())
}

/// Enables Xray's loopback-only expvar `metrics` endpoint for live traffic stats.
pub fn enable_loopback_metrics(raw: &str, metrics_port: u16) -> Result<String, String> {
    let mut root: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    let obj = root
        .as_object_mut()
        .ok_or_else(|| "Корень конфига не JSON-объект".to_string())?;

    obj.insert("stats".to_string(), json!({}));
    obj.insert(
        "metrics".to_string(),
        json!({
            "tag": "__sa05_metrics",
            "listen": format!("127.0.0.1:{metrics_port}")
        }),
    );

    let policy = obj
        .entry("policy")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| "policy не является объектом".to_string())?;
    let system = policy
        .entry("system")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| "policy.system не является объектом".to_string())?;
    system.insert("statsOutboundUplink".to_string(), Value::Bool(true));
    system.insert("statsOutboundDownlink".to_string(), Value::Bool(true));

    serde_json::to_string_pretty(&root).map_err(|e| e.to_string())
}

/// Returns the tags of non-direct proxy outbounds in the config for traffic accounting.
pub fn proxy_outbound_tags(raw: &str) -> Vec<String> {
    let Ok(root) = serde_json::from_str::<Value>(raw) else {
        return Vec::new();
    };
    let Some(outbounds) = root.get("outbounds").and_then(|v| v.as_array()) else {
        return Vec::new();
    };
    outbounds
        .iter()
        .filter_map(|o| {
            let protocol = o.get("protocol").and_then(|v| v.as_str()).unwrap_or("");
            if matches!(protocol, "" | "freedom" | "blackhole" | "dns") {
                return None;
            }
            o.get("tag")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
        })
        .collect()
}

/// Injects an HTTP inbound on `127.0.0.1:<http_port>` if none exists, so Windows System Proxy
/// mode can route browser/app traffic cleanly alongside the SOCKS inbound.
pub fn ensure_http_inbound(raw: &str, http_port: u16) -> Result<String, String> {
    let mut root: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    let inbounds = root
        .as_object_mut()
        .and_then(|o| o.get_mut("inbounds"))
        .and_then(|v| v.as_array_mut())
        .ok_or_else(|| "Нет массива inbounds".to_string())?;

    let has_http = inbounds
        .iter()
        .any(|ib| ib.get("protocol").and_then(|p| p.as_str()) == Some("http"));
    if !has_http {
        inbounds.push(json!({
            "tag": "__sa05_http_in",
            "listen": "127.0.0.1",
            "port": http_port,
            "protocol": "http",
            "settings": {}
        }));
    }
    serde_json::to_string_pretty(&root).map_err(|e| e.to_string())
}

/// Returns the first HTTP inbound port if present in the config.
pub fn find_http_port(raw: &str) -> Option<u16> {
    let root: Value = serde_json::from_str(raw).ok()?;
    let inbounds = root.get("inbounds")?.as_array()?;
    for ib in inbounds {
        if ib.get("protocol").and_then(|p| p.as_str()) == Some("http") {
            if let Some(port) = ib.get("port").and_then(|p| p.as_u64()) {
                if (1..=65535).contains(&port) {
                    return Some(port as u16);
                }
            }
        }
    }
    None
}

/// Resolves the HTTP inbound port for a profile: reuses an existing `http` inbound port if one
/// exists, otherwise picks the first free port starting from `socks_port + 1` that does not
/// collide with any configured inbound port.
pub fn resolve_http_port(raw: &str, socks_port: u16) -> u16 {
    if let Some(existing) = find_http_port(raw) {
        return existing;
    }

    let used_ports: Vec<u16> = serde_json::from_str::<Value>(raw)
        .ok()
        .and_then(|root| root.get("inbounds")?.as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter_map(|ib| ib.get("port")?.as_u64())
        .filter(|&p| (1..=65535).contains(&p))
        .map(|p| p as u16)
        .collect();

    let mut candidate = if socks_port < u16::MAX {
        socks_port + 1
    } else {
        socks_port - 1
    };

    for _ in 0..100 {
        if candidate != socks_port && !used_ports.contains(&candidate) && candidate >= 1024 {
            return candidate;
        }
        candidate = if candidate < u16::MAX {
            candidate + 1
        } else {
            10809
        };
    }

    if socks_port == 10809 {
        10810
    } else {
        10809
    }
}

/// Prepends highest-priority Xray process-based direct routing rules for excluded `.exe` names.
pub fn inject_process_exclusions(raw: &str, excluded_processes: &[String]) -> Result<String, String> {
    let cleaned: Vec<String> = excluded_processes
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if cleaned.is_empty() {
        return Ok(raw.to_string());
    }

    let mut root: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    let obj = root
        .as_object_mut()
        .ok_or_else(|| "Корень конфига не JSON-объект".to_string())?;

    let outbounds = obj
        .entry("outbounds")
        .or_insert_with(|| Value::Array(Vec::new()))
        .as_array_mut()
        .ok_or_else(|| "outbounds не является массивом".to_string())?;

    let direct_tag = outbounds
        .iter()
        .find_map(|o| {
            if o.get("protocol").and_then(|p| p.as_str()) == Some("freedom") {
                o.get("tag")
                    .and_then(|t| t.as_str())
                    .filter(|t| !t.is_empty())
                    .map(|t| t.to_string())
            } else {
                None
            }
        })
        .unwrap_or_else(|| {
            let tag = "__sa05_direct".to_string();
            outbounds.push(json!({
                "tag": tag,
                "protocol": "freedom"
            }));
            tag
        });

    let routing = obj
        .entry("routing")
        .or_insert_with(|| Value::Object(Map::new()))
        .as_object_mut()
        .ok_or_else(|| "routing не является объектом".to_string())?;

    let existing_rules = routing
        .get("rules")
        .and_then(|r| r.as_array())
        .cloned()
        .unwrap_or_default();

    let mut new_rules = vec![json!({
        "type": "field",
        "process": cleaned,
        "outboundTag": direct_tag
    })];
    new_rules.extend(existing_rules);
    routing.insert("rules".to_string(), Value::Array(new_rules));

    serde_json::to_string_pretty(&root).map_err(|e| e.to_string())
}

/// Extracts remote server endpoints from `outbounds` for the Host Ping screen.
pub fn extract_hosts(raw: &str) -> Vec<XrayHost> {
    let Ok(root) = serde_json::from_str::<Value>(raw) else {
        return Vec::new();
    };
    let Some(outbounds) = root.get("outbounds").and_then(|v| v.as_array()) else {
        return Vec::new();
    };

    let mut hosts = Vec::new();
    for (outbound_index, outbound) in outbounds.iter().enumerate() {
        let Some(obj) = outbound.as_object() else {
            continue;
        };
        let protocol = obj
            .get("protocol")
            .and_then(|v| v.as_str())
            .unwrap_or_default();
        if matches!(protocol, "" | "freedom" | "blackhole" | "dns" | "loopback") {
            continue;
        }
        let tag = obj
            .get("tag")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .unwrap_or(protocol)
            .to_string();

        let Some(settings) = obj.get("settings").and_then(|v| v.as_object()) else {
            continue;
        };

        // vnext (vless / vmess)
        if let Some(vnext) = settings.get("vnext").and_then(|v| v.as_array()) {
            for (ep_idx, ep) in vnext.iter().enumerate() {
                if let (Some(addr), Some(port)) = (
                    ep.get("address").and_then(|v| v.as_str()),
                    ep.get("port").and_then(|v| v.as_u64()),
                ) {
                    if !addr.is_empty() && (1..=65535).contains(&port) {
                        hosts.push(XrayHost {
                            id: format!("{outbound_index}:{ep_idx}:{addr}:{port}"),
                            outbound_index,
                            endpoint_index: ep_idx,
                            tag: tag.clone(),
                            protocol: protocol.to_string(),
                            address: addr.to_string(),
                            port: port as u16,
                        });
                    }
                }
            }
            continue;
        }

        // servers (trojan / shadowsocks / socks / http)
        if let Some(servers) = settings.get("servers").and_then(|v| v.as_array()) {
            for (ep_idx, ep) in servers.iter().enumerate() {
                if let (Some(addr), Some(port)) = (
                    ep.get("address").and_then(|v| v.as_str()),
                    ep.get("port").and_then(|v| v.as_u64()),
                ) {
                    if !addr.is_empty() && (1..=65535).contains(&port) {
                        hosts.push(XrayHost {
                            id: format!("{outbound_index}:{ep_idx}:{addr}:{port}"),
                            outbound_index,
                            endpoint_index: ep_idx,
                            tag: tag.clone(),
                            protocol: protocol.to_string(),
                            address: addr.to_string(),
                            port: port as u16,
                        });
                    }
                }
            }
            continue;
        }

        // direct address + port (hysteria / wireguard)
        if let (Some(addr), Some(port)) = (
            settings.get("address").and_then(|v| v.as_str()),
            settings.get("port").and_then(|v| v.as_u64()),
        ) {
            if !addr.is_empty() && (1..=65535).contains(&port) {
                hosts.push(XrayHost {
                    id: format!("{outbound_index}:0:{addr}:{port}"),
                    outbound_index,
                    endpoint_index: 0,
                    tag: tag.clone(),
                    protocol: protocol.to_string(),
                    address: addr.to_string(),
                    port: port as u16,
                });
            }
        }

        // wireguard peers[].endpoint ("host:port" or "[ipv6]:port")
        if let Some(peers) = settings.get("peers").and_then(|v| v.as_array()) {
            for (ep_idx, peer) in peers.iter().enumerate() {
                if let Some(endpoint) = peer.get("endpoint").and_then(|v| v.as_str()) {
                    if let Some((addr, port)) = parse_host_port(endpoint) {
                        hosts.push(XrayHost {
                            id: format!("{outbound_index}:wg{ep_idx}:{addr}:{port}"),
                            outbound_index,
                            endpoint_index: ep_idx,
                            tag: tag.clone(),
                            protocol: protocol.to_string(),
                            address: addr,
                            port,
                        });
                    }
                }
            }
        }
    }
    hosts
}

fn parse_host_port(endpoint: &str) -> Option<(String, u16)> {
    let trimmed = endpoint.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix('[') {
        let (host, port_str) = rest.split_once("]:")?;
        let port = port_str.parse::<u16>().ok()?;
        if !host.is_empty() && port > 0 {
            return Some((host.to_string(), port));
        }
        return None;
    }
    let (host, port_str) = trimmed.rsplit_once(':')?;
    let port = port_str.parse::<u16>().ok()?;
    if !host.is_empty() && port > 0 {
        Some((host.to_string(), port))
    } else {
        None
    }
}

/// Builds an isolated temporary Xray config for pinging a single `XrayHost`.
pub fn build_ping_config(
    raw: &str,
    host: &XrayHost,
    socks_port: u16,
) -> Result<XrayPingConfig, String> {
    let root: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    let probe_url = root
        .get("burstObservatory")
        .and_then(|b| b.get("pingConfig"))
        .and_then(|p| p.get("destination"))
        .and_then(|d| d.as_str())
        .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
        .or_else(|| {
            root.get("observatory")
                .and_then(|o| o.get("probeUrl"))
                .and_then(|u| u.as_str())
                .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
        })
        .unwrap_or("https://www.gstatic.com/generate_204")
        .to_string();

    let outbounds = root
        .get("outbounds")
        .and_then(|v| v.as_array())
        .ok_or_else(|| "В конфиге нет outbounds".to_string())?;
    let target_outbound = outbounds
        .get(host.outbound_index)
        .cloned()
        .ok_or_else(|| "Выбранный outbound не найден".to_string())?;

    let ping_root = json!({
        "log": { "loglevel": "error" },
        "inbounds": [{
            "tag": "ping-socks",
            "listen": "127.0.0.1",
            "port": socks_port,
            "protocol": "socks",
            "settings": { "udp": true }
        }],
        "outbounds": [target_outbound]
    });

    let runtime_json = serde_json::to_string_pretty(&ping_root).map_err(|e| e.to_string())?;
    Ok(XrayPingConfig {
        runtime_json,
        probe_url,
        timeout_ms: 8_000,
    })
}

/// Extracts remote server hostnames/IPs from outbounds so TUN routing can bypass them
/// and prevent VPN traffic loops.
pub fn extract_remote_addresses(raw: &str) -> Vec<String> {
    extract_hosts(raw)
        .into_iter()
        .map(|h| h.address)
        .collect()
}

fn collect_outbound_addresses(obj: &Map<String, Value>) -> Vec<String> {
    let mut out = Vec::new();
    let Some(settings) = obj.get("settings").and_then(|v| v.as_object()) else {
        return out;
    };
    if let Some(vnext) = settings.get("vnext").and_then(|v| v.as_array()) {
        for ep in vnext {
            if let Some(addr) = ep.get("address").and_then(|v| v.as_str()) {
                if !addr.is_empty() {
                    out.push(addr.to_string());
                }
            }
        }
    }
    if let Some(servers) = settings.get("servers").and_then(|v| v.as_array()) {
        for ep in servers {
            if let Some(addr) = ep.get("address").and_then(|v| v.as_str()) {
                if !addr.is_empty() {
                    out.push(addr.to_string());
                }
            }
        }
    }
    if let Some(addr) = settings.get("address").and_then(|v| v.as_str()) {
        if !addr.is_empty() {
            out.push(addr.to_string());
        }
    }
    if let Some(peers) = settings.get("peers").and_then(|v| v.as_array()) {
        for peer in peers {
            if let Some(endpoint) = peer.get("endpoint").and_then(|v| v.as_str()) {
                if let Some((host, _)) = parse_host_port(endpoint) {
                    out.push(host);
                }
            }
        }
    }
    out
}

/// Hardens an Xray runtime config for Windows TUN mode:
/// 1. Ensures `socks` inbounds have `routeOnly` sniffing if no sniffing config exists so
///    domain-based routing rules (`geosite:ru`, etc.) still work on raw IP packets from `tun2socks`.
/// 2. Adds an unbound `__sa05_direct_loopback` freedom outbound + top-priority rule for
///    `127.0.0.0/8` and `::1/128` (Windows `IP_UNICAST_IF` fails on loopback destinations).
/// 3. Binds all non-loopback, non-`dialerProxy` outbounds (`freedom` + proxies) to
///    `physical_interface` via `streamSettings.sockopt.interface` so direct rules and
///    dynamic/CDN proxy endpoints never loop back into `sa05-tun`.
/// 4. Seeds `dns.hosts` (and `sockopt.domainStrategy` on hostname proxy outbounds) with
///    pre-resolved server IPs so Xray does not deadlock querying `sa05-tun` DNS to resolve
///    its own proxy server.
pub fn configure_tun_runtime(
    raw: &str,
    physical_interface: &str,
    resolved_hosts: &BTreeMap<String, Vec<String>>,
    dns_domain_strategy: &str,
) -> Result<String, String> {
    let mut root: Value = serde_json::from_str(raw).map_err(|e| e.to_string())?;
    let obj = root
        .as_object_mut()
        .ok_or_else(|| "Корень конфига не JSON-объект".to_string())?;

    if let Some(inbounds) = obj.get_mut("inbounds").and_then(|v| v.as_array_mut()) {
        for inbound in inbounds.iter_mut() {
            let Some(ib) = inbound.as_object_mut() else {
                continue;
            };
            if ib.get("protocol").and_then(|v| v.as_str()) == Some("socks")
                && !ib.contains_key("sniffing")
            {
                ib.insert(
                    "sniffing".to_string(),
                    json!({
                        "enabled": true,
                        "destOverride": ["http", "tls", "quic"],
                        "routeOnly": true
                    }),
                );
            }
        }
    }

    let outbounds = obj
        .entry("outbounds")
        .or_insert_with(|| Value::Array(Vec::new()))
        .as_array_mut()
        .ok_or_else(|| "outbounds не является массивом".to_string())?;

    const LOOPBACK_TAG: &str = "__sa05_direct_loopback";
    for outbound in outbounds.iter_mut() {
        let Some(ob) = outbound.as_object_mut() else {
            continue;
        };
        let tag = ob.get("tag").and_then(|v| v.as_str()).unwrap_or("");
        let protocol = ob.get("protocol").and_then(|v| v.as_str()).unwrap_or("");
        if tag == LOOPBACK_TAG
            || matches!(protocol, "" | "blackhole" | "dns" | "loopback")
        {
            continue;
        }

        let has_dialer_proxy = ob
            .get("streamSettings")
            .and_then(|s| s.get("sockopt"))
            .and_then(|so| so.get("dialerProxy"))
            .and_then(|dp| dp.as_str())
            .is_some_and(|s| !s.trim().is_empty());
        if has_dialer_proxy {
            continue;
        }

        let has_resolved_hostname = protocol != "freedom"
            && collect_outbound_addresses(ob).iter().any(|addr| {
                addr.parse::<IpAddr>().is_err() && resolved_hosts.contains_key(addr)
            });

        let stream = ob
            .entry("streamSettings")
            .or_insert_with(|| Value::Object(Map::new()));
        if !stream.is_object() {
            *stream = Value::Object(Map::new());
        }
        let stream_obj = stream
            .as_object_mut()
            .ok_or_else(|| "streamSettings не является объектом".to_string())?;
        let sockopt = stream_obj
            .entry("sockopt")
            .or_insert_with(|| Value::Object(Map::new()));
        if !sockopt.is_object() {
            *sockopt = Value::Object(Map::new());
        }
        let sockopt_obj = sockopt
            .as_object_mut()
            .ok_or_else(|| "sockopt не является объектом".to_string())?;

        let existing_iface = sockopt_obj
            .get("interface")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if existing_iface.is_empty() && !physical_interface.is_empty() {
            sockopt_obj.insert(
                "interface".to_string(),
                Value::String(physical_interface.to_string()),
            );
        }

        if has_resolved_hostname
            && sockopt_obj
                .get("domainStrategy")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .is_empty()
        {
            sockopt_obj.insert(
                "domainStrategy".to_string(),
                Value::String(dns_domain_strategy.to_string()),
            );
        }
    }

    if !outbounds
        .iter()
        .any(|o| o.get("tag").and_then(|v| v.as_str()) == Some(LOOPBACK_TAG))
    {
        outbounds.push(json!({
            "tag": LOOPBACK_TAG,
            "protocol": "freedom"
        }));
    }

    let routing = obj
        .entry("routing")
        .or_insert_with(|| Value::Object(Map::new()));
    if !routing.is_object() {
        *routing = Value::Object(Map::new());
    }
    let routing_obj = routing
        .as_object_mut()
        .ok_or_else(|| "routing не является объектом".to_string())?;
    let existing_rules = routing_obj
        .get("rules")
        .and_then(|r| r.as_array())
        .cloned()
        .unwrap_or_default();
    let mut new_rules = vec![json!({
        "type": "field",
        "ip": ["127.0.0.0/8", "::1/128"],
        "outboundTag": LOOPBACK_TAG
    })];
    new_rules.extend(existing_rules);
    routing_obj.insert("rules".to_string(), Value::Array(new_rules));

    if !resolved_hosts.is_empty() {
        let dns = obj
            .entry("dns")
            .or_insert_with(|| Value::Object(Map::new()));
        if !dns.is_object() {
            *dns = Value::Object(Map::new());
        }
        let dns_obj = dns
            .as_object_mut()
            .ok_or_else(|| "dns не является объектом".to_string())?;
        if !dns_obj.contains_key("servers") {
            dns_obj.insert("servers".to_string(), json!(["localhost"]));
        }
        let hosts = dns_obj
            .entry("hosts")
            .or_insert_with(|| Value::Object(Map::new()));
        if !hosts.is_object() {
            *hosts = Value::Object(Map::new());
        }
        if let Some(hosts_obj) = hosts.as_object_mut() {
            for (domain, ips) in resolved_hosts {
                if !ips.is_empty() && !hosts_obj.contains_key(domain) {
                    hosts_obj.insert(domain.clone(), json!(ips));
                }
            }
        }
    }

    serde_json::to_string_pretty(&root).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_contract_and_extracts_hosts() {
        let cfg = r#"{
            "inbounds": [{"protocol": "socks", "listen": "127.0.0.1", "port": 10808, "settings": {"udp": true}}],
            "outbounds": [{"tag": "proxy", "protocol": "vless", "settings": {"vnext": [{"address": "1.2.3.4", "port": 443}]}}]
        }"#;
        let validated = validate(cfg).expect("valid config");
        assert_eq!(validated.socks_port, 10808);
        let hosts = extract_hosts(cfg);
        assert_eq!(hosts.len(), 1);
        assert_eq!(hosts[0].address, "1.2.3.4");
        assert_eq!(hosts[0].port, 443);
    }

    #[test]
    fn rejects_missing_udp() {
        let cfg = r#"{
            "inbounds": [{"protocol": "socks", "listen": "127.0.0.1", "port": 10808, "settings": {"udp": false}}],
            "outbounds": []
        }"#;
        assert!(validate(cfg).is_err());
    }

    #[test]
    fn resolves_http_port_without_collision() {
        let cfg = r#"{
            "inbounds": [
                {"protocol": "socks", "listen": "127.0.0.1", "port": 10808, "settings": {"udp": true}},
                {"protocol": "dokodemo-door", "listen": "127.0.0.1", "port": 10809}
            ],
            "outbounds": []
        }"#;
        assert_eq!(resolve_http_port(cfg, 10808), 10810);

        let cfg_with_http = r#"{
            "inbounds": [
                {"protocol": "socks", "listen": "127.0.0.1", "port": 10808, "settings": {"udp": true}},
                {"protocol": "http", "listen": "127.0.0.1", "port": 20809}
            ],
            "outbounds": []
        }"#;
        assert_eq!(resolve_http_port(cfg_with_http, 10808), 20809);
    }

    #[test]
    fn enables_loopback_metrics_and_collects_proxy_tags() {
        let cfg = r#"{
            "inbounds": [{"protocol": "socks", "listen": "127.0.0.1", "port": 10808, "settings": {"udp": true}}],
            "outbounds": [
                {"tag": "proxy-de", "protocol": "vless", "settings": {}},
                {"tag": "direct", "protocol": "freedom"},
                {"tag": "block", "protocol": "blackhole"}
            ]
        }"#;
        assert_eq!(proxy_outbound_tags(cfg), vec!["proxy-de".to_string()]);
        let with_metrics = enable_loopback_metrics(cfg, 45678).expect("metrics");
        let parsed: Value = serde_json::from_str(&with_metrics).expect("json");
        assert_eq!(parsed["metrics"]["listen"], "127.0.0.1:45678");
        assert_eq!(parsed["policy"]["system"]["statsOutboundDownlink"], true);
    }

    #[test]
    fn configures_tun_runtime_with_interface_loopback_and_dns_hosts() {
        let cfg = r#"{
            "inbounds": [{"protocol": "socks", "listen": "127.0.0.1", "port": 10808, "settings": {"udp": true}}],
            "outbounds": [
                {"tag": "proxy", "protocol": "vless", "settings": {"vnext": [{"address": "node.example.com", "port": 443}]}},
                {"tag": "direct", "protocol": "freedom"},
                {"tag": "block", "protocol": "blackhole"},
                {"tag": "chained", "protocol": "vless", "streamSettings": {"sockopt": {"dialerProxy": "proxy"}}}
            ],
            "routing": {
                "rules": [{"type": "field", "ip": ["geoip:ru"], "outboundTag": "direct"}]
            }
        }"#;
        let mut resolved = BTreeMap::new();
        resolved.insert("node.example.com".to_string(), vec!["1.2.3.4".to_string()]);

        let out = configure_tun_runtime(cfg, "Ethernet", &resolved, "UseIPv4").expect("tun cfg");
        let parsed: Value = serde_json::from_str(&out).expect("json");

        assert_eq!(parsed["inbounds"][0]["sniffing"]["enabled"], true);
        assert_eq!(parsed["inbounds"][0]["sniffing"]["routeOnly"], true);
        assert_eq!(
            parsed["outbounds"][0]["streamSettings"]["sockopt"]["interface"],
            "Ethernet"
        );
        assert_eq!(
            parsed["outbounds"][0]["streamSettings"]["sockopt"]["domainStrategy"],
            "UseIPv4"
        );
        assert_eq!(
            parsed["outbounds"][1]["streamSettings"]["sockopt"]["interface"],
            "Ethernet"
        );
        assert!(parsed["outbounds"][2].get("streamSettings").is_none());
        assert!(parsed["outbounds"][3]["streamSettings"]["sockopt"]
            .get("interface")
            .is_none());
        assert_eq!(parsed["outbounds"][4]["tag"], "__sa05_direct_loopback");
        assert!(parsed["outbounds"][4].get("streamSettings").is_none());
        assert_eq!(
            parsed["routing"]["rules"][0]["outboundTag"],
            "__sa05_direct_loopback"
        );
        assert_eq!(parsed["dns"]["hosts"]["node.example.com"][0], "1.2.3.4");
        assert_eq!(parsed["dns"]["servers"][0], "localhost");
    }

    #[test]
    fn extracts_wireguard_peer_endpoints() {
        let cfg = r#"{
            "inbounds": [{"protocol": "socks", "listen": "127.0.0.1", "port": 10808, "settings": {"udp": true}}],
            "outbounds": [
                {"tag": "wg", "protocol": "wireguard", "settings": {"peers": [{"endpoint": "vpn.wg.test:51820"}]}}
            ]
        }"#;
        let addrs = extract_remote_addresses(cfg);
        assert_eq!(addrs, vec!["vpn.wg.test".to_string()]);
    }
}
