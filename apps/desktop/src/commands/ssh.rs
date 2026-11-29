//! Tauri command surface for [`arc_ssh::SshManager`] and the persisted
//! SSH host / key catalogue in [`arc_session_manager::ssh`].
//!
//! Frontend contract (see apps/frontend/src/lib/tauri.ts):
//!   invoke("ssh_connect",       { opts: SshConnectOpts })             -> id
//!   invoke("ssh_write",         { id, data })                         -> ()
//!   invoke("ssh_resize",        { id, cols, rows })                   -> ()
//!   invoke("ssh_close",         { id })                               -> ()
//!   invoke("ssh_host_list",     { workspaceId? })                     -> Vec<SshHost>
//!   invoke("ssh_host_upsert",   { input: SshHostInput })              -> SshHost
//!   invoke("ssh_host_delete",   { id })                               -> ()
//!   invoke("ssh_host_password_set", { hostId, password, remember })   -> ()
//!   invoke("ssh_config_read",   {})                                   -> Vec<SshConfigHost>
//!   invoke("ssh_key_list",      {})                                   -> Vec<SshKey>
//!   invoke("ssh_key_generate",  { opts: GenerateKeyOpts })            -> SshKeyWithPublic
//!   invoke("ssh_key_import",    { opts: ImportKeyOpts })              -> SshKey
//!   invoke("ssh_key_delete",    { id, deleteFiles? })                 -> ()
//!   invoke("ssh_session_logs",  { hostId, limit? })                   -> Vec<SshSessionLogEntry>
//!   invoke("ssh_host_key_respond", { promptId, accept })              -> ()
//!   invoke("ssh_forward_list",  { id })                               -> Vec<ForwardInfo>
//!   invoke("ssh_forward_add",   { id, spec: ForwardSpec })            -> Vec<ForwardInfo>
//!   invoke("ssh_forward_set_active", { id, forwardId, active })      -> Vec<ForwardInfo>
//!   invoke("ssh_forward_remove", { id, forwardId })                   -> Vec<ForwardInfo>
//!
//! Shell output streams to the frontend over a per-connect `tauri::ipc::Channel`
//! carrying raw bytes (point-to-point, no JSON-number-array bloat, no fan-out to
//! other windows) — same shape as the PTY path. Low-frequency events stay on the
//! global bus:
//!   "ssh://log/<id>"   -> { id, entry: SshLogEvent }
//!   "ssh://exit/<id>"  -> { id, code: number | null }
//!   "ssh://forward/<id>" -> { id, forwards: Vec<ForwardInfo> } — the whole
//!                         list, whenever a forward or a connection through
//!                         one changes.
//!   "ssh://host-key"   -> HostKeyPromptDto — an unknown host key is blocking a
//!                         handshake; answer with `ssh_host_key_respond`.
//!
//! A password host with no password on hand fails `ssh_connect` /
//! `ssh_fs_connect` with "password required: <host id>" (the host may be the
//! jump host). The UI asks for it, hands it to `ssh_host_password_set`, and
//! connects again. A password the server rejects is forgotten, so the next
//! attempt asks again rather than failing the same way forever.

use std::path::PathBuf;
use std::sync::Arc;

use arc_session_manager::{ssh as ssh_db, SessionStore, SshHost, SshHostInput, SshKey, SshSessionLogEntry};
use arc_ssh::{
    generate_key, load_key_metadata, ForwardInfo, ForwardSpec, GeneratedKey, SshAuth,
    SshConfigHost, SshConnectOpts, SshLogEvent, SshLogin, SshManager,
};
use keyring::Entry;
use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, State};

/// OS-credential-vault service name for SSH passphrases. Distinct from the
/// `dev.arc.terminal` service used by API keys so we can list/delete the
/// two scopes independently.
const SSH_KEYRING_SERVICE: &str = "dev.arc.terminal.ssh";

/// Vault account for a host's password, beside the key passphrases (which
/// are keyed by bare key id) in the same service.
fn password_account(host_id: &str) -> String {
    format!("host-password:{host_id}")
}

/// Prefix of the error a password host fails with when no password is on
/// hand; the host id follows. The UI matches on it.
const PASSWORD_NEEDED: &str = "password required: ";

#[derive(Default)]
pub struct SshState {
    pub manager: Arc<SshManager>,
    /// Host-key prompts waiting on a human, keyed by prompt id.
    ///
    /// The handshake is parked on the other end of each sender, so an entry
    /// left here is a stalled connection. `ssh_host_key_respond` removes the
    /// one it answers, and the arc-ssh side gives up after its own timeout, so
    /// a prompt the user simply closes doesn't leak either.
    pub host_key_prompts: Arc<dashmap::DashMap<String, tokio::sync::oneshot::Sender<bool>>>,
    /// Passwords given with "Remember" off, by host id. Held in memory until
    /// Arc quits (or the server rejects one) so reconnects and the remote
    /// file tree don't ask again every time; never written anywhere.
    pub session_passwords: Arc<dashmap::DashMap<String, String>>,
}

/// A host key nobody has vouched for yet, on its way to the UI.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostKeyPromptDto {
    /// Answer with this via `ssh_host_key_respond`.
    pub prompt_id: String,
    pub host: String,
    pub port: u16,
    /// `SHA256:…` — the string to compare against what the server's admin
    /// published, which is the only thing that makes this prompt meaningful.
    pub fingerprint: String,
    pub algorithm: String,
}

/// Bridge one connection's host-key questions to the frontend.
///
/// Returns the sender to hand to arc-ssh. The spawned pump ends when that
/// sender is dropped, i.e. when the handshake is over either way.
pub(crate) fn host_key_bridge(app: AppHandle, state: &SshState) -> arc_ssh::HostKeyAsker {
    let (tx, mut rx) = tokio::sync::mpsc::channel::<arc_ssh::HostKeyPrompt>(1);
    let prompts = state.host_key_prompts.clone();
    tauri::async_runtime::spawn(async move {
        while let Some(p) = rx.recv().await {
            let prompt_id = uuid::Uuid::new_v4().to_string();
            prompts.insert(prompt_id.clone(), p.reply);
            let dto = HostKeyPromptDto {
                prompt_id: prompt_id.clone(),
                host: p.host,
                port: p.port,
                fingerprint: p.fingerprint,
                algorithm: p.algorithm,
            };
            // If the event can't be delivered there is no one to answer, so
            // drop the reply sender immediately rather than leaving the
            // handshake to sit out its full timeout. A dropped sender reads
            // as a refusal on the arc-ssh side.
            if app.emit("ssh://host-key", &dto).is_err() {
                prompts.remove(&prompt_id);
            }
        }
    });
    tx
}

/// Answer a host-key prompt. Unknown ids are a no-op — the connection may have
/// already given up, or the user may have answered twice.
#[tauri::command]
pub async fn ssh_host_key_respond(
    state: State<'_, SshState>,
    prompt_id: String,
    accept: bool,
) -> Result<(), String> {
    if let Some((_, reply)) = state.host_key_prompts.remove(&prompt_id) {
        let _ = reply.send(accept);
    }
    Ok(())
}

// ---------- connection ----------------------------------------------------

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConnectInvoke {
    pub host_id: String,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Debug, Serialize, Clone)]
struct SshLogEventOut {
    id: String,
    entry: SshLogEvent,
}

#[derive(Debug, Serialize, Clone)]
struct SshForwardEvent {
    id: String,
    forwards: Vec<ForwardInfo>,
}

#[derive(Debug, Serialize, Clone)]
struct SshExitEvent {
    id: String,
    code: Option<i32>,
}

#[tauri::command]
pub async fn ssh_connect(
    app: AppHandle,
    state: State<'_, SshState>,
    store: State<'_, SessionStore>,
    payload: SshConnectInvoke,
    on_data: Channel<InvokeResponseBody>,
) -> Result<String, String> {
    // Resolve the host record so we know which identity to load.
    let host = ssh_db::host_get(store.pool(), &payload.host_id)
        .await
        .map_err(|e| format!("host lookup: {e}"))?
        .ok_or_else(|| format!("unknown ssh host: {}", payload.host_id))?;

    let opts = SshConnectOpts {
        target: resolve_login(&store, &state, &host).await?,
        jump: resolve_jump(&store, &state, &host).await?,
        cols: payload.cols.max(1),
        rows: payload.rows.max(1),
        startup_cmd: host.startup_cmd.clone(),
        keepalive_secs: host.keepalive_secs.max(0) as u32,
        forwards: parse_forwards(&host.forwards)?,
    };

    // Interactive session: there is a window to put a host-key prompt in.
    let asker = host_key_bridge(app.clone(), &state);
    let result = state
        .manager
        .connect(opts, Some(asker))
        .await
        .map_err(|e| forget_rejected_password(&state, &host, format!("{e:#}")))?;

    let id = result.id.clone();
    let log_topic = format!("ssh://log/{id}");
    let exit_topic = format!("ssh://exit/{id}");

    // Bump last_used on the host record (fire-and-forget; non-fatal).
    let _ = ssh_db::host_touch(store.pool(), &host.id).await;

    // Drain shell output straight onto the per-connect raw IPC channel — no
    // JSON-number-array bloat and no fan-out to other windows (the same fix
    // applied to the PTY path). `on_data` is registered on the JS side before
    // this command runs, so no early shell output is dropped.
    {
        let mut rx = result.data_rx;
        let id_for_data = id.clone();
        tokio::spawn(async move {
            while let Some(bytes) = rx.recv().await {
                if on_data.send(InvokeResponseBody::Raw(bytes)).is_err() {
                    break;
                }
            }
            tracing::debug!(id = %id_for_data, "ssh data stream closed");
        });
    }

    // Forward logs → ssh://log/<id>  + persist to ssh_session_logs
    {
        let app = app.clone();
        let mut rx = result.log_rx;
        let id_for_log = id.clone();
        let host_id_for_log = host.id.clone();
        let pool = store.pool().clone();
        tokio::spawn(async move {
            while let Some(entry) = rx.recv().await {
                let _ = ssh_db::log_append(
                    &pool,
                    &host_id_for_log,
                    &id_for_log,
                    entry.at,
                    &entry.level,
                    &entry.msg,
                )
                .await;
                if app
                    .emit(
                        &log_topic,
                        SshLogEventOut {
                            id: id_for_log.clone(),
                            entry,
                        },
                    )
                    .is_err()
                {
                    break;
                }
            }
        });
    }

    // Forward status → ssh://forward/<id>. The watch coalesces a burst of
    // connections into one wake-up, and the pause caps it at ten events a
    // second, so a browser on a SOCKS forward can't flood the bus.
    if let Ok(mut changed) = state.manager.forward_watch(&id) {
        let app = app.clone();
        let manager = state.manager.clone();
        let id_for_fwd = id.clone();
        let topic = format!("ssh://forward/{id}");
        tokio::spawn(async move {
            while changed.changed().await.is_ok() {
                let Ok(forwards) = manager.forward_list(&id_for_fwd).await else {
                    break;
                };
                let event = SshForwardEvent {
                    id: id_for_fwd.clone(),
                    forwards,
                };
                if app.emit(&topic, event).is_err() {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
        });
    }

    // Forward exit code once.
    {
        let app = app.clone();
        let rx = result.exit_rx;
        let id_for_exit = id.clone();
        tokio::spawn(async move {
            if let Ok(code) = rx.await {
                let _ = app.emit(
                    &exit_topic,
                    SshExitEvent {
                        id: id_for_exit.clone(),
                        code,
                    },
                );
            }
        });
    }

    Ok(id)
}

#[tauri::command]
pub async fn ssh_write(
    state: State<'_, SshState>,
    id: String,
    data: String,
) -> Result<(), String> {
    state
        .manager
        .write(&id, data.as_bytes())
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn ssh_resize(
    state: State<'_, SshState>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state
        .manager
        .resize(&id, cols, rows)
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn ssh_close(state: State<'_, SshState>, id: String) -> Result<(), String> {
    state.manager.close(&id).await.map_err(|e| format!("{e:#}"))
}

// ---------- port forwards on a live session -------------------------------

#[tauri::command]
pub async fn ssh_forward_list(
    state: State<'_, SshState>,
    id: String,
) -> Result<Vec<ForwardInfo>, String> {
    state.manager.forward_list(&id).await.map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn ssh_forward_add(
    state: State<'_, SshState>,
    id: String,
    spec: ForwardSpec,
) -> Result<Vec<ForwardInfo>, String> {
    state
        .manager
        .forward_add(&id, spec)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn ssh_forward_set_active(
    state: State<'_, SshState>,
    id: String,
    forward_id: String,
    active: bool,
) -> Result<Vec<ForwardInfo>, String> {
    state
        .manager
        .forward_set_active(&id, &forward_id, active)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn ssh_forward_remove(
    state: State<'_, SshState>,
    id: String,
    forward_id: String,
) -> Result<Vec<ForwardInfo>, String> {
    state
        .manager
        .forward_remove(&id, &forward_id)
        .await
        .map_err(|e| format!("{e:#}"))
}

// ---------- hosts ---------------------------------------------------------

#[tauri::command]
pub async fn ssh_host_list(
    store: State<'_, SessionStore>,
    workspace_id: Option<String>,
) -> Result<Vec<SshHost>, String> {
    ssh_db::host_list(store.pool(), workspace_id.as_deref())
        .await
        .map_err(|e| format!("{e}"))
}

#[tauri::command]
pub async fn ssh_host_upsert(
    state: State<'_, SshState>,
    store: State<'_, SessionStore>,
    mut input: SshHostInput,
) -> Result<SshHost, String> {
    // Round-trip through ForwardSpec so only well-formed, valid forwards are
    // ever stored.
    let forwards = parse_forwards(&input.forwards)?;
    for spec in &forwards {
        spec.validate().map_err(|e| format!("forward: {e}"))?;
    }
    input.forwards = forwards
        .iter()
        .map(|f| serde_json::to_value(f).map_err(|e| e.to_string()))
        .collect::<Result<_, _>>()?;

    if let Some(jump_id) = input.jump_host_id.as_deref() {
        let hosts = ssh_db::host_list(store.pool(), None)
            .await
            .map_err(|e| format!("{e}"))?;
        let jump = hosts
            .iter()
            .find(|h| h.id == jump_id)
            .ok_or_else(|| format!("unknown jump host: {jump_id}"))?;
        let host_id = input.id.as_deref();
        let jumped_through = host_id.is_some_and(|id| {
            hosts
                .iter()
                .any(|h| h.id != id && h.jump_host_id.as_deref() == Some(id))
        });
        arc_ssh::check_jump(host_id, jump_id, jump.jump_host_id.as_deref(), jumped_through)
            .map_err(|e| format!("{e}"))?;
    }

    // A host that stops using a password shouldn't leave one behind.
    if input.auth != "password" {
        if let Some(id) = input.id.as_deref() {
            forget_password(&state, id);
        }
    }

    ssh_db::host_upsert(store.pool(), input)
        .await
        .map_err(|e| format!("{e}"))
}

#[tauri::command]
pub async fn ssh_host_delete(
    state: State<'_, SshState>,
    store: State<'_, SessionStore>,
    id: String,
) -> Result<(), String> {
    forget_password(&state, &id);
    ssh_db::host_delete(store.pool(), &id)
        .await
        .map_err(|e| format!("{e}"))
}

/// Give a password host its password: into the OS credential vault when
/// `remember`, otherwise only into memory for this run of Arc.
#[tauri::command]
pub async fn ssh_host_password_set(
    state: State<'_, SshState>,
    host_id: String,
    password: String,
    remember: bool,
) -> Result<(), String> {
    forget_password(&state, &host_id);
    if remember {
        Entry::new(SSH_KEYRING_SERVICE, &password_account(&host_id))
            .and_then(|e| e.set_password(&password))
            .map_err(|e| format!("keyring set: {e}"))?;
    } else {
        state.session_passwords.insert(host_id, password);
    }
    Ok(())
}

/// The concrete hosts in `~/.ssh/config`, for "Import from SSH config".
#[tauri::command]
pub async fn ssh_config_read() -> Result<Vec<SshConfigHost>, String> {
    tokio::task::spawn_blocking(arc_ssh::read_ssh_config)
        .await
        .map_err(|e| format!("join: {e}"))?
        .map_err(|e| format!("{e:#}"))
}

fn forget_password(state: &SshState, host_id: &str) {
    state.session_passwords.remove(host_id);
    if let Ok(entry) = Entry::new(SSH_KEYRING_SERVICE, &password_account(host_id)) {
        let _ = entry.delete_credential();
    }
}

/// Pass a connect error through, first forgetting the password it rejected:
/// the jump host's when the jump host refused it, otherwise the target's.
fn forget_rejected_password(state: &SshState, host: &SshHost, err: String) -> String {
    if err.contains(arc_ssh::PASSWORD_REJECTED) {
        let rejected = match host.jump_host_id.as_deref() {
            Some(jump) if err.starts_with("jump host") => jump,
            _ => host.id.as_str(),
        };
        forget_password(state, rejected);
    }
    err
}

// ---------- keys ----------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct GenerateKeyOpts {
    /// Human-friendly name and on-disk filename. The private key is written
    /// to `~/.ssh/<name>` and the public key to `~/.ssh/<name>.pub`.
    pub name: String,
    /// "ed25519" (recommended) or "rsa".
    pub algorithm: String,
    /// Embedded in the public-key line. Defaults to `<user>@<host>` when
    /// the frontend doesn't supply one.
    #[serde(default)]
    pub comment: Option<String>,
    /// Optional passphrase. Stored in the OS credential vault under
    /// `dev.arc.terminal.ssh`/<key id>.
    #[serde(default)]
    pub passphrase: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct SshKeyWithPublic {
    #[serde(flatten)]
    pub key: SshKey,
    /// OpenSSH-format public-key line, ready to paste into
    /// `~/.ssh/authorized_keys` on the remote host.
    pub public_openssh: String,
}

#[tauri::command]
pub async fn ssh_key_list(store: State<'_, SessionStore>) -> Result<Vec<SshKey>, String> {
    ssh_db::key_list(store.pool()).await.map_err(|e| format!("{e}"))
}

#[tauri::command]
pub async fn ssh_key_generate(
    store: State<'_, SessionStore>,
    opts: GenerateKeyOpts,
) -> Result<SshKeyWithPublic, String> {
    let ssh_dir = arc_ssh::default_ssh_dir()
        .ok_or_else(|| "could not resolve ~/.ssh".to_string())?;
    if !ssh_dir.exists() {
        std::fs::create_dir_all(&ssh_dir).map_err(|e| format!("create {}: {e}", ssh_dir.display()))?;
    }
    let path: PathBuf = ssh_dir.join(&opts.name);
    let comment = opts
        .comment
        .clone()
        .unwrap_or_else(|| format!("arc-{}", hostname()));

    let pp_for_gen = opts.passphrase.as_deref().filter(|s| !s.is_empty());
    let generated: GeneratedKey = tokio::task::spawn_blocking({
        let path = path.clone();
        let algorithm = opts.algorithm.clone();
        let comment = comment.clone();
        let passphrase = pp_for_gen.map(|s| s.to_string());
        move || generate_key(&path, &algorithm, &comment, passphrase.as_deref())
    })
    .await
    .map_err(|e| format!("join: {e}"))?
    .map_err(|e| format!("{e:#}"))?;

    let has_passphrase = opts
        .passphrase
        .as_ref()
        .map(|s| !s.is_empty())
        .unwrap_or(false);

    let inserted = ssh_db::key_insert(
        store.pool(),
        &opts.name,
        &path.to_string_lossy(),
        &generated.kind,
        &generated.fingerprint,
        has_passphrase,
    )
    .await
    .map_err(|e| format!("{e}"))?;

    if let Some(pp) = opts.passphrase.as_ref().filter(|s| !s.is_empty()) {
        let entry = Entry::new(SSH_KEYRING_SERVICE, &inserted.id)
            .map_err(|e| format!("keyring entry: {e}"))?;
        entry.set_password(pp).map_err(|e| format!("keyring set: {e}"))?;
    }

    Ok(SshKeyWithPublic {
        key: inserted,
        public_openssh: generated.public_openssh,
    })
}

#[derive(Debug, Deserialize)]
pub struct ImportKeyOpts {
    /// Human-friendly name (defaults to the filename).
    pub name: String,
    /// Absolute path to an existing OpenSSH-format private key.
    pub path: String,
    /// Optional passphrase. If the key turns out to be encrypted but no
    /// passphrase was supplied the import fails with a clear error.
    #[serde(default)]
    pub passphrase: Option<String>,
}

#[tauri::command]
pub async fn ssh_key_import(
    store: State<'_, SessionStore>,
    opts: ImportKeyOpts,
) -> Result<SshKey, String> {
    let path = PathBuf::from(&opts.path);
    let pp = opts.passphrase.clone();

    let meta: GeneratedKey = tokio::task::spawn_blocking(move || {
        load_key_metadata(&path, pp.as_deref())
    })
    .await
    .map_err(|e| format!("join: {e}"))?
    .map_err(|e| format!("{e:#}"))?;

    let has_passphrase = opts
        .passphrase
        .as_ref()
        .map(|s| !s.is_empty())
        .unwrap_or(false);

    let inserted = ssh_db::key_insert(
        store.pool(),
        &opts.name,
        &opts.path,
        &meta.kind,
        &meta.fingerprint,
        has_passphrase,
    )
    .await
    .map_err(|e| format!("{e}"))?;

    if let Some(pp) = opts.passphrase.as_ref().filter(|s| !s.is_empty()) {
        let entry = Entry::new(SSH_KEYRING_SERVICE, &inserted.id)
            .map_err(|e| format!("keyring entry: {e}"))?;
        entry.set_password(pp).map_err(|e| format!("keyring set: {e}"))?;
    }

    Ok(inserted)
}

#[tauri::command]
pub async fn ssh_key_delete(
    store: State<'_, SessionStore>,
    id: String,
    delete_files: Option<bool>,
) -> Result<(), String> {
    let key = ssh_db::key_get(store.pool(), &id)
        .await
        .map_err(|e| format!("{e}"))?;

    if let Some(k) = &key {
        if k.has_passphrase {
            if let Ok(entry) = Entry::new(SSH_KEYRING_SERVICE, &k.id) {
                let _ = entry.delete_credential();
            }
        }
        if delete_files.unwrap_or(false) {
            let priv_path = PathBuf::from(&k.path);
            let pub_path = priv_path.with_extension("pub");
            let _ = std::fs::remove_file(&priv_path);
            let _ = std::fs::remove_file(&pub_path);
        }
    }

    ssh_db::key_delete(store.pool(), &id)
        .await
        .map_err(|e| format!("{e}"))
}

// ---------- session logs --------------------------------------------------

#[tauri::command]
pub async fn ssh_session_logs(
    store: State<'_, SessionStore>,
    host_id: String,
    limit: Option<i64>,
) -> Result<Vec<SshSessionLogEntry>, String> {
    ssh_db::log_load_recent(store.pool(), &host_id, limit.unwrap_or(500))
        .await
        .map_err(|e| format!("{e}"))
}

fn hostname() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "arc".to_string())
}

// ─── remote filesystem (SFTP) ────────────────────────────────────────────
//
//   invoke("ssh_fs_connect",    { hostId, path? })        -> String (abs root)
//   invoke("ssh_fs_disconnect", { hostId })               -> ()
//   invoke("ssh_fs_connected",  { hostId })               -> bool
//   invoke("ssh_fs_read_dir",   { hostId, path })         -> RemoteDirEntry[]
//   invoke("ssh_fs_read_file",  { hostId, path })         -> String
//   invoke("ssh_fs_write_file", { hostId, path, contents })-> ()
//   invoke("ssh_fs_create_dir", { hostId, path })         -> ()
//   invoke("ssh_fs_rename",     { hostId, from, to })     -> ()
//   invoke("ssh_fs_remove",     { hostId, path, isDir })  -> ()
//
// Keyed by host id, so a host has exactly one remote-filesystem connection
// however many tabs are open against it. It is deliberately separate from the
// interactive session above: closing the terminal tab must not take the file
// tree down with it.

#[derive(Default)]
pub struct SftpState {
    pub manager: Arc<arc_ssh::SftpManager>,
}

/// Resolve a saved host into connect options, unlocking its secrets from the
/// OS credential vault. Shared with `ssh_connect`'s flow — same lookups, minus
/// the PTY dimensions.
async fn remote_fs_opts(
    store: &SessionStore,
    state: &SshState,
    host: &SshHost,
) -> Result<arc_ssh::RemoteFsOpts, String> {
    Ok(arc_ssh::RemoteFsOpts {
        target: resolve_login(store, state, host).await?,
        jump: resolve_jump(store, state, host).await?,
    })
}

/// A saved host's address and sign-in, with its key passphrase or password
/// unlocked from the OS credential vault.
async fn resolve_login(
    store: &SessionStore,
    state: &SshState,
    host: &SshHost,
) -> Result<SshLogin, String> {
    let auth = match host.auth.as_str() {
        "agent" => SshAuth::Agent,
        "password" => {
            let password = match vault_get(&password_account(&host.id))? {
                Some(pw) => pw,
                None => state
                    .session_passwords
                    .get(&host.id)
                    .map(|pw| pw.clone())
                    .ok_or_else(|| format!("{PASSWORD_NEEDED}{}", host.id))?,
            };
            SshAuth::Password { password }
        }
        _ => {
            let identity_id = host
                .identity_id
                .as_ref()
                .ok_or_else(|| format!("host '{}' has no identity configured", host.name))?;
            let identity = ssh_db::key_get(store.pool(), identity_id)
                .await
                .map_err(|e| format!("identity lookup: {e}"))?
                .ok_or_else(|| format!("unknown ssh key: {identity_id}"))?;
            let passphrase = if identity.has_passphrase {
                vault_get(&identity.id)?
            } else {
                None
            };
            SshAuth::Key {
                identity_path: identity.path,
                passphrase,
            }
        }
    };
    Ok(SshLogin {
        host: host.host.clone(),
        port: host.port as u16,
        username: host.username.clone(),
        auth,
    })
}

fn vault_get(account: &str) -> Result<Option<String>, String> {
    match Entry::new(SSH_KEYRING_SERVICE, account).and_then(|e| e.get_password()) {
        Ok(secret) => Ok(Some(secret)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(err) => Err(format!("keyring: {err}")),
    }
}

/// The host's jump host, if it has one. Re-checks the one-level rule here too:
/// the saved rows may predate it, or the jump host may have gained a jump of
/// its own since.
async fn resolve_jump(
    store: &SessionStore,
    state: &SshState,
    host: &SshHost,
) -> Result<Option<SshLogin>, String> {
    let Some(jump_id) = host.jump_host_id.as_deref() else {
        return Ok(None);
    };
    let jump = ssh_db::host_get(store.pool(), jump_id)
        .await
        .map_err(|e| format!("jump host lookup: {e}"))?
        .ok_or_else(|| format!("unknown jump host: {jump_id}"))?;
    arc_ssh::check_jump(Some(&host.id), jump_id, jump.jump_host_id.as_deref(), false)
        .map_err(|e| format!("{e}"))?;
    resolve_login(store, state, &jump).await.map(Some)
}

fn parse_forwards(raw: &[serde_json::Value]) -> Result<Vec<ForwardSpec>, String> {
    raw.iter()
        .map(|v| serde_json::from_value(v.clone()).map_err(|e| format!("forward: {e}")))
        .collect()
}

/// Connect (or reconnect) the remote filesystem for `host_id` and return the
/// absolute root to open. `path` defaults to the login directory.
#[tauri::command]
pub async fn ssh_fs_connect(
    app: AppHandle,
    state: State<'_, SftpState>,
    ssh: State<'_, SshState>,
    store: State<'_, SessionStore>,
    host_id: String,
    path: Option<String>,
) -> Result<String, String> {
    let host = ssh_db::host_get(store.pool(), &host_id)
        .await
        .map_err(|e| format!("host lookup: {e}"))?
        .ok_or_else(|| format!("unknown ssh host: {host_id}"))?;
    let opts = remote_fs_opts(&store, &ssh, &host).await?;
    // A remote workspace can be mounted without ever opening a terminal to
    // that host, so it needs to be able to ask about an unknown key too —
    // otherwise mounting a new host would just fail with no way forward.
    // Shares SshState's prompt map so one `ssh_host_key_respond` answers both.
    let asker = host_key_bridge(app.clone(), &ssh);
    state
        .manager
        .connect(&host_id, opts, Some(asker))
        .await
        .map_err(|e| forget_rejected_password(&ssh, &host, format!("{e:#}")))?;
    // Off by default: a terminal tab to the same host usually holds the same
    // local ports already.
    if host.remote_workspace_forwards && !host.forwards.is_empty() {
        state
            .manager
            .start_forwards(&host_id, parse_forwards(&host.forwards)?)
            .await
            .map_err(|e| format!("{e:#}"))?;
    }
    // "." resolves to the login directory, which is the right default root
    // and doubles as a check that the session actually works.
    let target = path.unwrap_or_else(|| ".".to_string());
    state
        .manager
        .canonicalize(&host_id, &target)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn ssh_fs_disconnect(state: State<'_, SftpState>, host_id: String) -> Result<(), String> {
    state.manager.disconnect(&host_id);
    Ok(())
}

#[tauri::command]
pub async fn ssh_fs_connected(state: State<'_, SftpState>, host_id: String) -> Result<bool, String> {
    Ok(state.manager.is_connected(&host_id))
}

#[tauri::command]
pub async fn ssh_fs_read_dir(
    state: State<'_, SftpState>,
    host_id: String,
    path: String,
) -> Result<Vec<arc_ssh::RemoteDirEntry>, String> {
    state
        .manager
        .read_dir(&host_id, &path)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn ssh_fs_read_file(
    state: State<'_, SftpState>,
    host_id: String,
    path: String,
) -> Result<String, String> {
    state
        .manager
        .read_file(&host_id, &path)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn ssh_fs_write_file(
    state: State<'_, SftpState>,
    host_id: String,
    path: String,
    contents: String,
) -> Result<(), String> {
    state
        .manager
        .write_file(&host_id, &path, &contents)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn ssh_fs_create_dir(
    state: State<'_, SftpState>,
    host_id: String,
    path: String,
) -> Result<(), String> {
    state
        .manager
        .create_dir(&host_id, &path)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn ssh_fs_rename(
    state: State<'_, SftpState>,
    host_id: String,
    from: String,
    to: String,
) -> Result<(), String> {
    state
        .manager
        .rename(&host_id, &from, &to)
        .await
        .map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub async fn ssh_fs_remove(
    state: State<'_, SftpState>,
    host_id: String,
    path: String,
    is_dir: bool,
) -> Result<(), String> {
    state
        .manager
        .remove(&host_id, &path, is_dir)
        .await
        .map_err(|e| format!("{e:#}"))
}
