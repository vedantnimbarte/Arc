//! Read the user's `~/.ssh/config` so its hosts can be imported.
//!
//! Only what an import needs: concrete `Host` aliases (patterns with `*` or
//! `?` and negations are skipped), and per block `HostName`, `User`, `Port`,
//! `IdentityFile` (with `~` expanded) and the first hop of `ProxyJump`. As in
//! `ssh`, the first value seen for a keyword wins. `Match` blocks, `Include`
//! and `Host *` defaults are not applied.

use std::path::Path;

use anyhow::{Context, Result};
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SshConfigHost {
    pub alias: String,
    /// `HostName`, or the alias when there is none.
    pub host_name: String,
    pub user: Option<String>,
    pub port: u16,
    pub identity_file: Option<String>,
    /// The first `ProxyJump` hop's host part (`user@` and `:port` dropped),
    /// usually another alias.
    pub proxy_jump: Option<String>,
}

#[derive(Default)]
struct Block {
    aliases: Vec<String>,
    host_name: Option<String>,
    user: Option<String>,
    port: Option<u16>,
    identity_file: Option<String>,
    proxy_jump: Option<String>,
}

impl Block {
    fn flush(self, out: &mut Vec<SshConfigHost>) {
        for alias in &self.aliases {
            out.push(SshConfigHost {
                alias: alias.clone(),
                host_name: self.host_name.clone().unwrap_or_else(|| alias.clone()),
                user: self.user.clone(),
                port: self.port.unwrap_or(22),
                identity_file: self.identity_file.clone(),
                proxy_jump: self.proxy_jump.clone(),
            });
        }
    }
}

/// Parse config text. `home` expands a leading `~` in `IdentityFile`.
pub fn parse_ssh_config(text: &str, home: Option<&Path>) -> Vec<SshConfigHost> {
    let mut out = Vec::new();
    // None while outside a Host block (top of file, or inside a Match).
    let mut block: Option<Block> = None;
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        // `Keyword value`, `Keyword=value` or `Keyword = value`.
        let split = line
            .find(|c: char| c.is_whitespace() || c == '=')
            .unwrap_or(line.len());
        let key = line[..split].to_ascii_lowercase();
        let value = line[split..]
            .trim_start_matches(|c: char| c.is_whitespace() || c == '=')
            .trim();
        let first = unquote(value.split_whitespace().next().unwrap_or(""));
        match key.as_str() {
            "host" => {
                if let Some(b) = block.take() {
                    b.flush(&mut out);
                }
                let aliases = value
                    .split_whitespace()
                    .map(unquote)
                    .filter(|a| !a.contains(['*', '?']) && !a.starts_with('!'))
                    .map(str::to_string)
                    .collect();
                block = Some(Block {
                    aliases,
                    ..Block::default()
                });
            }
            "match" => {
                if let Some(b) = block.take() {
                    b.flush(&mut out);
                }
            }
            _ => {
                let Some(b) = block.as_mut() else { continue };
                if first.is_empty() {
                    continue;
                }
                match key.as_str() {
                    "hostname" => {
                        b.host_name.get_or_insert_with(|| first.to_string());
                    }
                    "user" => {
                        b.user.get_or_insert_with(|| first.to_string());
                    }
                    "port" => {
                        if b.port.is_none() {
                            b.port = first.parse().ok();
                        }
                    }
                    "identityfile" => {
                        b.identity_file
                            .get_or_insert_with(|| expand_home(unquote(value), home));
                    }
                    "proxyjump" if b.proxy_jump.is_none() && !first.eq_ignore_ascii_case("none") => {
                        b.proxy_jump = Some(jump_host(first));
                    }
                    _ => {}
                }
            }
        }
    }
    if let Some(b) = block {
        b.flush(&mut out);
    }
    out
}

/// `~/.ssh/config`, parsed. No file means no hosts, not an error.
pub fn read_ssh_config() -> Result<Vec<SshConfigHost>> {
    let Some(dir) = crate::default_ssh_dir() else {
        return Ok(Vec::new());
    };
    let path = dir.join("config");
    let text = match std::fs::read_to_string(&path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e).with_context(|| format!("read {}", path.display())),
    };
    let mut hosts = parse_ssh_config(&text, dir.parent());
    // No `User` means "my own login name" to ssh, so say so here too.
    let me = std::env::var("USER").or_else(|_| std::env::var("USERNAME")).ok();
    for h in hosts.iter_mut().filter(|h| h.user.is_none()) {
        h.user = me.clone();
    }
    Ok(hosts)
}

fn unquote(s: &str) -> &str {
    s.strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .unwrap_or(s)
}

fn expand_home(path: &str, home: Option<&Path>) -> String {
    match (path.strip_prefix('~'), home) {
        (Some(rest), Some(home)) if rest.is_empty() || rest.starts_with(['/', '\\']) => {
            home.join(rest.trim_start_matches(['/', '\\'])).to_string_lossy().into_owned()
        }
        _ => path.to_string(),
    }
}

/// `user@bastion:2222,next` -> `bastion`; `[::1]:22` -> `::1`.
fn jump_host(value: &str) -> String {
    let hop = value.split(',').next().unwrap_or(value);
    let hop = hop.rsplit_once('@').map_or(hop, |(_, h)| h);
    if let Some(rest) = hop.strip_prefix('[') {
        return rest.split(']').next().unwrap_or(rest).to_string();
    }
    hop.split(':').next().unwrap_or(hop).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"
# defaults
Host *
    User nobody
    ServerAliveInterval 30

Host bastion
    HostName bastion.example.com
    User ops
    Port 2222
    IdentityFile ~/.ssh/id_ed25519
    IdentityFile ~/.ssh/ignored

Host web web-alias *.internal !skip
  HostName=10.0.4.21
  User = deploy
  ProxyJump ops@bastion:2222,other

host db
    proxyjump none
    IdentityFile "C:\keys\db key"

Match host foo
    User matched

Host plain
"#;

    #[test]
    fn parses_concrete_hosts() {
        let home = Path::new("/home/me");
        let hosts = parse_ssh_config(SAMPLE, Some(home));
        let aliases: Vec<_> = hosts.iter().map(|h| h.alias.as_str()).collect();
        assert_eq!(aliases, ["bastion", "web", "web-alias", "db", "plain"]);

        let bastion = &hosts[0];
        assert_eq!(bastion.host_name, "bastion.example.com");
        assert_eq!(bastion.user.as_deref(), Some("ops"));
        assert_eq!(bastion.port, 2222);
        // First IdentityFile wins, with ~ expanded.
        assert_eq!(
            bastion.identity_file.as_deref(),
            Some(home.join(".ssh/id_ed25519").to_string_lossy().as_ref())
        );
        assert_eq!(bastion.proxy_jump, None);

        let web = &hosts[1];
        assert_eq!(web.host_name, "10.0.4.21");
        assert_eq!(web.user.as_deref(), Some("deploy"));
        assert_eq!(web.port, 22);
        assert_eq!(web.identity_file, None);
        assert_eq!(web.proxy_jump.as_deref(), Some("bastion"));
        assert_eq!(hosts[2].host_name, "10.0.4.21");

        let db = &hosts[3];
        assert_eq!(db.proxy_jump, None);
        assert_eq!(db.identity_file.as_deref(), Some(r"C:\keys\db key"));
        // Match blocks end the Host block before them and are not applied.
        assert_eq!(db.user, None);

        let plain = &hosts[4];
        assert_eq!(plain.host_name, "plain");
        assert_eq!(plain.user, None);
    }

    #[test]
    fn jump_host_takes_the_first_hop() {
        assert_eq!(jump_host("bastion"), "bastion");
        assert_eq!(jump_host("me@b:22,c"), "b");
        assert_eq!(jump_host("[::1]:2200"), "::1");
    }

    #[test]
    fn empty_config_has_no_hosts() {
        assert!(parse_ssh_config("", None).is_empty());
        assert!(parse_ssh_config("User x\nPort 1\n", None).is_empty());
    }
}
