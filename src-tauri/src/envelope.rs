use argon2::{Algorithm, Argon2, Params, Version};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    XChaCha20Poly1305, XNonce,
};
use flate2::{read::DeflateDecoder, write::DeflateEncoder, Compression};
use rand::{rngs::OsRng, RngCore};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use zeroize::Zeroizing;

pub const MAGIC: &[u8; 4] = b"QJN2";
pub const ENVELOPE_VERSION: u8 = 0x02;
pub const FLAG_COMPRESSED: u8 = 0x01;
pub const FLAG_ENCRYPTED: u8 = 0x02;
pub const NONCE_LEN: usize = 24;
pub const VAULT_META_FILE: &str = ".qingji-vault.json";

const AAD_WRAP_PWD: &[u8] = b"QJN2-WRAP-PWD-V2";
const AAD_WRAP_REC: &[u8] = b"QJN2-WRAP-REC-V2";

// OWASP-aligned interactive Argon2id parameters: 32 MiB, 2 iterations, 1 lane.
// Fast on desktop (~35ms) and Android (~120ms) while strongly resisting GPU/ASIC brute-force.
const DEFAULT_ARGON2_M_KIB: u32 = 32 * 1024;
const DEFAULT_ARGON2_T: u32 = 2;
const DEFAULT_ARGON2_P: u32 = 1;

const RECOVERY_ALPHABET: &[u8] = b"23456789ABCDEFGHJKMNPQRSTUVWXYZ";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EnvelopeError {
    VaultLocked,
    InvalidPassword,
    Corrupted(String),
    Crypto(String),
}

impl std::fmt::Display for EnvelopeError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            EnvelopeError::VaultLocked => write!(f, "VAULT_LOCKED: 笔记库已加密，请先输入主密码解锁"),
            EnvelopeError::InvalidPassword => write!(f, "密码或恢复密钥不正确"),
            EnvelopeError::Corrupted(m) => write!(f, "文件格式损坏或已被篡改：{m}"),
            EnvelopeError::Crypto(m) => write!(f, "加密引擎错误：{m}"),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultMeta {
    pub version: u8,
    pub kdf: String,
    pub argon2_m_kib: u32,
    pub argon2_t: u32,
    pub argon2_p: u32,
    pub password_salt_b64: String,
    pub password_nonce_b64: String,
    pub password_wrapped_dek_b64: String,
    pub recovery_salt_b64: String,
    pub recovery_nonce_b64: String,
    pub recovery_wrapped_dek_b64: String,
    pub created_at_ms: u64,
}

#[derive(Default)]
pub struct VaultKeyState {
    keys: Mutex<HashMap<String, Zeroizing<[u8; 32]>>>,
}

impl VaultKeyState {
    fn canonical_key(root: &Path) -> String {
        fs::canonicalize(root)
            .unwrap_or_else(|_| root.to_path_buf())
            .to_string_lossy()
            .to_string()
    }

    pub fn set(&self, root: &Path, dek: Zeroizing<[u8; 32]>) {
        if let Ok(mut map) = self.keys.lock() {
            map.insert(Self::canonical_key(root), dek);
        }
    }

    pub fn get(&self, root: &Path) -> Option<Zeroizing<[u8; 32]>> {
        self.keys
            .lock()
            .ok()
            .and_then(|map| map.get(&Self::canonical_key(root)).cloned())
    }

    pub fn lock(&self, root: &Path) -> bool {
        if let Ok(mut map) = self.keys.lock() {
            map.remove(&Self::canonical_key(root)).is_some()
        } else {
            false
        }
    }

    pub fn is_unlocked(&self, root: &Path) -> bool {
        self.keys
            .lock()
            .map(|map| map.contains_key(&Self::canonical_key(root)))
            .unwrap_or(false)
    }
}

pub fn vault_meta_path(root: &Path) -> PathBuf {
    root.join(VAULT_META_FILE)
}

pub fn load_vault_meta(root: &Path) -> Result<Option<VaultMeta>, String> {
    let path = vault_meta_path(root);
    if !path.is_file() {
        return Ok(None);
    }
    let raw = fs::read_to_string(&path).map_err(|e| format!("读取加密库配置失败：{e}"))?;
    let meta: VaultMeta =
        serde_json::from_str(&raw).map_err(|e| format!("解析加密库配置失败：{e}"))?;
    Ok(Some(meta))
}

pub fn save_vault_meta(root: &Path, meta: &VaultMeta) -> Result<(), String> {
    let path = vault_meta_path(root);
    let tmp = root.join(format!("{VAULT_META_FILE}.tmp"));
    let json = serde_json::to_string_pretty(meta).map_err(|e| format!("序列化加密配置失败：{e}"))?;
    fs::write(&tmp, json.as_bytes()).map_err(|e| format!("写入加密配置失败：{e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("替换加密配置失败：{e}"))?;
    Ok(())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn random_bytes<const N: usize>() -> [u8; N] {
    let mut buf = [0u8; N];
    OsRng.fill_bytes(&mut buf);
    buf
}

fn derive_kek(secret: &[u8], salt: &[u8], m_kib: u32, t: u32, p: u32) -> Result<Zeroizing<[u8; 32]>, EnvelopeError> {
    let params = Params::new(m_kib, t, p, Some(32))
        .map_err(|e| EnvelopeError::Crypto(format!("Argon2 参数错误：{e}")))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut out = Zeroizing::new([0u8; 32]);
    argon2
        .hash_password_into(secret, salt, &mut *out)
        .map_err(|e| EnvelopeError::Crypto(format!("密钥派生失败：{e}")))?;
    Ok(out)
}

fn wrap_dek(kek: &[u8; 32], dek: &[u8; 32], aad: &[u8]) -> Result<([u8; NONCE_LEN], Vec<u8>), EnvelopeError> {
    let nonce_bytes = random_bytes::<NONCE_LEN>();
    let cipher = XChaCha20Poly1305::new(kek.into());
    let ciphertext = cipher
        .encrypt(
            XNonce::from_slice(&nonce_bytes),
            Payload {
                msg: dek.as_slice(),
                aad,
            },
        )
        .map_err(|_| EnvelopeError::Crypto("封装主密钥失败".into()))?;
    Ok((nonce_bytes, ciphertext))
}

fn unwrap_dek(kek: &[u8; 32], nonce: &[u8], ciphertext: &[u8], aad: &[u8]) -> Result<Zeroizing<[u8; 32]>, EnvelopeError> {
    if nonce.len() != NONCE_LEN {
        return Err(EnvelopeError::Corrupted("Nonce 长度无效".into()));
    }
    let cipher = XChaCha20Poly1305::new(kek.into());
    let plain = cipher
        .decrypt(
            XNonce::from_slice(nonce),
            Payload {
                msg: ciphertext,
                aad,
            },
        )
        .map_err(|_| EnvelopeError::InvalidPassword)?;
    if plain.len() != 32 {
        return Err(EnvelopeError::Corrupted("主密钥长度异常".into()));
    }
    let mut out = Zeroizing::new([0u8; 32]);
    out.copy_from_slice(&plain);
    Ok(out)
}

pub fn generate_recovery_key() -> String {
    let mut raw = [0u8; 24];
    OsRng.fill_bytes(&mut raw);
    let chars: Vec<char> = raw
        .iter()
        .map(|b| RECOVERY_ALPHABET[(*b as usize) % RECOVERY_ALPHABET.len()] as char)
        .collect();
    chars
        .chunks(4)
        .map(|chunk| chunk.iter().collect::<String>())
        .collect::<Vec<_>>()
        .join("-")
}

pub fn normalize_recovery_key(input: &str) -> String {
    input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .flat_map(|c| c.to_uppercase())
        .collect()
}

pub fn create_vault_meta_with_params(
    password: &str,
    m_kib: u32,
    t: u32,
    p: u32,
) -> Result<(VaultMeta, Zeroizing<[u8; 32]>, String), EnvelopeError> {
    if password.trim().len() < 6 {
        return Err(EnvelopeError::Crypto("主密码长度至少 6 位".into()));
    }
    let dek = Zeroizing::new(random_bytes::<32>());
    let recovery_key = generate_recovery_key();
    let norm_rec = normalize_recovery_key(&recovery_key);

    let pwd_salt = random_bytes::<16>();
    let pwd_kek = derive_kek(password.as_bytes(), &pwd_salt, m_kib, t, p)?;
    let (pwd_nonce, pwd_wrapped) = wrap_dek(&pwd_kek, &dek, AAD_WRAP_PWD)?;

    let rec_salt = random_bytes::<16>();
    let rec_kek = derive_kek(norm_rec.as_bytes(), &rec_salt, m_kib, t, p)?;
    let (rec_nonce, rec_wrapped) = wrap_dek(&rec_kek, &dek, AAD_WRAP_REC)?;

    let meta = VaultMeta {
        version: ENVELOPE_VERSION,
        kdf: "argon2id".into(),
        argon2_m_kib: m_kib,
        argon2_t: t,
        argon2_p: p,
        password_salt_b64: B64.encode(pwd_salt),
        password_nonce_b64: B64.encode(pwd_nonce),
        password_wrapped_dek_b64: B64.encode(pwd_wrapped),
        recovery_salt_b64: B64.encode(rec_salt),
        recovery_nonce_b64: B64.encode(rec_nonce),
        recovery_wrapped_dek_b64: B64.encode(rec_wrapped),
        created_at_ms: now_ms(),
    };
    Ok((meta, dek, recovery_key))
}

pub fn create_vault_meta(
    password: &str,
) -> Result<(VaultMeta, Zeroizing<[u8; 32]>, String), EnvelopeError> {
    create_vault_meta_with_params(password, DEFAULT_ARGON2_M_KIB, DEFAULT_ARGON2_T, DEFAULT_ARGON2_P)
}

pub fn unlock_with_password(meta: &VaultMeta, password: &str) -> Result<Zeroizing<[u8; 32]>, EnvelopeError> {
    let salt = B64
        .decode(&meta.password_salt_b64)
        .map_err(|_| EnvelopeError::Corrupted("password salt 无效".into()))?;
    let nonce = B64
        .decode(&meta.password_nonce_b64)
        .map_err(|_| EnvelopeError::Corrupted("password nonce 无效".into()))?;
    let wrapped = B64
        .decode(&meta.password_wrapped_dek_b64)
        .map_err(|_| EnvelopeError::Corrupted("wrapped dek 无效".into()))?;
    let kek = derive_kek(
        password.as_bytes(),
        &salt,
        meta.argon2_m_kib,
        meta.argon2_t,
        meta.argon2_p,
    )?;
    unwrap_dek(&kek, &nonce, &wrapped, AAD_WRAP_PWD)
}

pub fn unlock_with_recovery_key(
    meta: &VaultMeta,
    recovery_key: &str,
) -> Result<Zeroizing<[u8; 32]>, EnvelopeError> {
    let norm = normalize_recovery_key(recovery_key);
    let salt = B64
        .decode(&meta.recovery_salt_b64)
        .map_err(|_| EnvelopeError::Corrupted("recovery salt 无效".into()))?;
    let nonce = B64
        .decode(&meta.recovery_nonce_b64)
        .map_err(|_| EnvelopeError::Corrupted("recovery nonce 无效".into()))?;
    let wrapped = B64
        .decode(&meta.recovery_wrapped_dek_b64)
        .map_err(|_| EnvelopeError::Corrupted("recovery wrapped dek 无效".into()))?;
    let kek = derive_kek(
        norm.as_bytes(),
        &salt,
        meta.argon2_m_kib,
        meta.argon2_t,
        meta.argon2_p,
    )?;
    unwrap_dek(&kek, &nonce, &wrapped, AAD_WRAP_REC)
}

pub fn rewrap_password(
    meta: &VaultMeta,
    dek: &[u8; 32],
    new_password: &str,
) -> Result<VaultMeta, EnvelopeError> {
    if new_password.trim().len() < 6 {
        return Err(EnvelopeError::Crypto("新密码长度至少 6 位".into()));
    }
    let pwd_salt = random_bytes::<16>();
    let pwd_kek = derive_kek(
        new_password.as_bytes(),
        &pwd_salt,
        meta.argon2_m_kib,
        meta.argon2_t,
        meta.argon2_p,
    )?;
    let (pwd_nonce, pwd_wrapped) = wrap_dek(&pwd_kek, dek, AAD_WRAP_PWD)?;
    let mut updated = meta.clone();
    updated.password_salt_b64 = B64.encode(pwd_salt);
    updated.password_nonce_b64 = B64.encode(pwd_nonce);
    updated.password_wrapped_dek_b64 = B64.encode(pwd_wrapped);
    Ok(updated)
}

fn compress_deflate(data: &[u8]) -> Result<Vec<u8>, EnvelopeError> {
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
    encoder
        .write_all(data)
        .map_err(|e| EnvelopeError::Crypto(format!("压缩失败：{e}")))?;
    encoder
        .finish()
        .map_err(|e| EnvelopeError::Crypto(format!("完成压缩失败：{e}")))
}

fn decompress_deflate(data: &[u8]) -> Result<Vec<u8>, EnvelopeError> {
    let mut decoder = DeflateDecoder::new(data);
    let mut out = Vec::new();
    decoder
        .read_to_end(&mut out)
        .map_err(|e| EnvelopeError::Corrupted(format!("解压失败：{e}")))?;
    Ok(out)
}

/// 将笔记内容编码为 QJN2 二进制信封：
/// - `dek == None`: L1（纯 DEFLATE 压缩二进制）
/// - `dek == Some(key)`: L2（DEFLATE 压缩 + XChaCha20-Poly1305 AEAD，Header 全段作为 AAD）
pub fn encode_note_bytes(content: &str, dek: Option<&[u8; 32]>) -> Result<Vec<u8>, EnvelopeError> {
    let compressed = compress_deflate(content.as_bytes())?;
    match dek {
        None => {
            let mut out = Vec::with_capacity(8 + compressed.len());
            out.extend_from_slice(MAGIC);
            out.push(ENVELOPE_VERSION);
            out.push(FLAG_COMPRESSED);
            out.extend_from_slice(&0u16.to_be_bytes());
            out.extend_from_slice(&compressed);
            Ok(out)
        }
        Some(key) => {
            let nonce_bytes = random_bytes::<NONCE_LEN>();
            let mut header = Vec::with_capacity(8 + NONCE_LEN);
            header.extend_from_slice(MAGIC);
            header.push(ENVELOPE_VERSION);
            header.push(FLAG_COMPRESSED | FLAG_ENCRYPTED);
            header.extend_from_slice(&(NONCE_LEN as u16).to_be_bytes());
            header.extend_from_slice(&nonce_bytes);

            let cipher = XChaCha20Poly1305::new(key.into());
            let ciphertext = cipher
                .encrypt(
                    XNonce::from_slice(&nonce_bytes),
                    Payload {
                        msg: compressed.as_slice(),
                        aad: header.as_slice(),
                    },
                )
                .map_err(|_| EnvelopeError::Crypto("加密笔记内容失败".into()))?;

            let mut out = Vec::with_capacity(header.len() + ciphertext.len());
            out.extend_from_slice(&header);
            out.extend_from_slice(&ciphertext);
            Ok(out)
        }
    }
}

/// 解码 `.qn` 字节流，返回 `(UTF-8 明文, 层级: 0=旧明文v1, 1=L1压缩, 2=L2加密)`。
pub fn decode_note_bytes(
    raw: &[u8],
    dek: Option<&[u8; 32]>,
) -> Result<(String, u8), EnvelopeError> {
    if raw.len() >= 8 && &raw[0..4] == MAGIC {
        let version = raw[4];
        if version != ENVELOPE_VERSION {
            return Err(EnvelopeError::Corrupted(format!(
                "不支持的信封版本：{version}"
            )));
        }
        let flags = raw[5];
        let header_len = u16::from_be_bytes([raw[6], raw[7]]) as usize;
        let payload_offset = 8 + header_len;
        if raw.len() < payload_offset {
            return Err(EnvelopeError::Corrupted("信封头长度越界".into()));
        }
        let header = &raw[0..payload_offset];
        let payload = &raw[payload_offset..];

        if flags == FLAG_COMPRESSED {
            let decompressed = decompress_deflate(payload)?;
            let text = String::from_utf8(decompressed)
                .map_err(|e| EnvelopeError::Corrupted(format!("UTF-8 解码失败：{e}")))?;
            return Ok((text, 1));
        }

        if flags == (FLAG_COMPRESSED | FLAG_ENCRYPTED) {
            if header_len != NONCE_LEN {
                return Err(EnvelopeError::Corrupted("加密信封 Nonce 长度异常".into()));
            }
            let key = dek.ok_or(EnvelopeError::VaultLocked)?;
            let nonce = &raw[8..8 + NONCE_LEN];
            let cipher = XChaCha20Poly1305::new(key.into());
            let decrypted = cipher
                .decrypt(
                    XNonce::from_slice(nonce),
                    Payload {
                        msg: payload,
                        aad: header,
                    },
                )
                .map_err(|_| EnvelopeError::Corrupted("密文校验失败（密钥不匹配或文件被篡改）".into()))?;
            let decompressed = decompress_deflate(&decrypted)?;
            let text = String::from_utf8(decompressed)
                .map_err(|e| EnvelopeError::Corrupted(format!("UTF-8 解码失败：{e}")))?;
            return Ok((text, 2));
        }

        return Err(EnvelopeError::Corrupted(format!(
            "未知信封标志位：0x{flags:02x}"
        )));
    }

    // 透明兼容旧版明文 JSON `.qn`（v1），下次保存将自动升级为 L1/L2
    let text = String::from_utf8(raw.to_vec())
        .map_err(|e| EnvelopeError::Corrupted(format!("非法的 UTF-8 文本：{e}")))?;
    Ok((text, 0))
}

/// 判断字节流是否为 L2 加密信封
pub fn is_l2_encrypted_bytes(raw: &[u8]) -> bool {
    raw.len() >= 8 && &raw[0..4] == MAGIC && raw[5] == (FLAG_COMPRESSED | FLAG_ENCRYPTED)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn l1_roundtrip_compresses_and_decodes() {
        let sample = "{\"version\":1,\"type\":\"doc\",\"content\":[{\"type\":\"paragraph\",\"content\":[{\"type\":\"text\",\"text\":\"QNote 笔记 L1 压缩信封测试内容，重复文本重复文本重复文本重复文本重复文本\"}]}]}";
        let encoded = encode_note_bytes(sample, None).expect("encode L1");
        assert!(encoded.starts_with(MAGIC));
        assert_eq!(encoded[5], FLAG_COMPRESSED);
        assert!(encoded.len() < sample.len());

        let (decoded, level) = decode_note_bytes(&encoded, None).expect("decode L1");
        assert_eq!(level, 1);
        assert_eq!(decoded, sample);
    }

    #[test]
    fn legacy_v1_plaintext_decodes_transparently() {
        let legacy = r#"{"version":1,"body":"hello QNote"}"#;
        let (decoded, level) = decode_note_bytes(legacy.as_bytes(), None).expect("decode v1");
        assert_eq!(level, 0);
        assert_eq!(decoded, legacy);
    }

    #[test]
    fn l2_encrypt_decrypt_and_tamper_detection() {
        let (meta, dek, recovery_key) =
            create_vault_meta_with_params("my-strong-pass-123", 1024, 1, 1).expect("create vault");
        let plaintext = r#"{"version":1,"secret":"绝密商业计划书与私人日记"}"#;

        let encrypted = encode_note_bytes(plaintext, Some(&dek)).expect("encode L2");
        assert!(is_l2_encrypted_bytes(&encrypted));
        // Ciphertext must not contain plaintext bytes
        assert!(!encrypted
            .windows("绝密".len())
            .any(|w| w == "绝密".as_bytes()));

        // Locked vault must reject decode
        let locked_err = decode_note_bytes(&encrypted, None).unwrap_err();
        assert_eq!(locked_err, EnvelopeError::VaultLocked);

        // Unlock with password
        let unlocked = unlock_with_password(&meta, "my-strong-pass-123").expect("unlock pwd");
        let (decoded, level) = decode_note_bytes(&encrypted, Some(&unlocked)).expect("decode L2");
        assert_eq!(level, 2);
        assert_eq!(decoded, plaintext);

        // Wrong password must fail
        let wrong_err = unlock_with_password(&meta, "wrong-password").unwrap_err();
        assert_eq!(wrong_err, EnvelopeError::InvalidPassword);

        // Tamper ciphertext byte -> Poly1305 must reject
        let mut tampered = encrypted.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0x01;
        assert!(decode_note_bytes(&tampered, Some(&unlocked)).is_err());

        // Tamper header AAD byte (nonce) -> Poly1305 must reject
        let mut tampered_hdr = encrypted.clone();
        tampered_hdr[10] ^= 0x80;
        assert!(decode_note_bytes(&tampered_hdr, Some(&unlocked)).is_err());

        // Unlock with recovery key (even with lowercase & spaces) and rewrap password
        let rec_unlocked = unlock_with_recovery_key(&meta, &recovery_key.to_lowercase())
            .expect("unlock recovery");
        assert_eq!(*rec_unlocked, *dek);

        let updated_meta =
            rewrap_password(&meta, &rec_unlocked, "brand-new-pass-456").expect("rewrap");
        assert!(unlock_with_password(&updated_meta, "my-strong-pass-123").is_err());
        let new_unlocked =
            unlock_with_password(&updated_meta, "brand-new-pass-456").expect("unlock new pwd");
        let (decoded_after_reset, _) =
            decode_note_bytes(&encrypted, Some(&new_unlocked)).expect("decode after reset");
        assert_eq!(decoded_after_reset, plaintext);
    }
}
