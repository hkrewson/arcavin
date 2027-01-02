use super::*;
use ring::aead::{AES_256_GCM, Aad, LessSafeKey, Nonce, UnboundKey};
use serde_json::{Value, from_value, json};
use webauthn_rs::prelude::{
    Passkey, PublicKeyCredential, RegisterPublicKeyCredential, Url, Webauthn, WebauthnBuilder,
};

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct Proof {
    code: Option<String>,
    #[schema(value_type = Option<Value>)]
    credential: Option<Credential>,
}

// Deserialize once in the size-limited request extractor. The WebAuthn verifier
// still checks the signed response against the server-held challenge.
#[derive(Deserialize)]
#[serde(untagged)]
enum Credential {
    Registration(Box<RegisterPublicKeyCredential>),
    Authentication(Box<PublicKeyCredential>),
}

#[derive(Serialize, ToSchema)]
pub struct Challenge {
    enroll: bool,
    secret: Option<String>,
    recovery: Vec<String>,
    options: Option<Value>,
}

pub enum SignIn {
    Complete(Session),
    Pending(Challenge),
}

#[derive(Serialize, Deserialize)]
struct Pending {
    reset: Option<String>,
    seed: Option<Vec<u8>>,
    recovery: Vec<String>,
    state: Option<Value>,
}

const DENIED: ServiceError = ServiceError::Unauthenticated;
const UNAVAILABLE: ServiceError = ServiceError::Unavailable;
fn key() -> ResultOf<LessSafeKey> {
    let path = std::env::var("ARCAVIN_MFA_KEY_FILE").map_err(|_| UNAVAILABLE)?;
    let bytes = std::fs::read(path).map_err(|_| UNAVAILABLE)?;
    Ok(LessSafeKey::new(
        UnboundKey::new(&AES_256_GCM, &bytes).map_err(|_| UNAVAILABLE)?,
    ))
}
fn setup(id: Uuid) -> ResultOf<(String, Vec<u8>)> {
    let mut seed = [0; 20];
    let mut nonce = [0; 12];
    getrandom::fill(&mut seed).map_err(|_| UNAVAILABLE)?;
    getrandom::fill(&mut nonce).map_err(|_| UNAVAILABLE)?;
    let mut sealed = seed.to_vec();
    key()?
        .seal_in_place_append_tag(
            Nonce::assume_unique_for_key(nonce),
            Aad::from(id.as_bytes()),
            &mut sealed,
        )
        .map_err(|_| UNAVAILABLE)?;
    sealed.extend(nonce);
    Ok((totp_rs::Secret::new_stack(seed).to_base32(), sealed))
}
fn check(id: Uuid, mut sealed: Vec<u8>, code: &str) -> ResultOf<i64> {
    if sealed.len() != 48 || code.len() != 6 || !code.bytes().all(|c| c.is_ascii_digit()) {
        return Err(DENIED);
    }
    let nonce = Nonce::try_assume_unique_for_key(&sealed.split_off(36)).map_err(|_| UNAVAILABLE)?;
    let seed = key()?
        .open_in_place(nonce, Aad::from(id.as_bytes()), &mut sealed)
        .map_err(|_| UNAVAILABLE)?;
    let otp = totp_rs::Builder::new()
        .with_secret(seed.to_vec())
        .with_algorithm(totp_rs::Algorithm::SHA1)
        .with_digits(6)
        .with_skew(1)
        .with_step_duration(30)
        .build()
        .map_err(|_| UNAVAILABLE)?;
    otp.check_current(code)
        .map(|step| step as i64)
        .ok_or(DENIED)
}
fn relying_party() -> ResultOf<Webauthn> {
    let origin = std::env::var("ARCAVIN_STUDIO_ORIGIN").map_err(|_| UNAVAILABLE)?;
    let url = Url::parse(&origin).map_err(|_| UNAVAILABLE)?;
    let domain = url.domain().ok_or(UNAVAILABLE)?;
    if (url.scheme() != "https" && !(url.scheme() == "http" && domain == "localhost"))
        || url.origin().ascii_serialization() != origin
    {
        return Err(UNAVAILABLE);
    }
    WebauthnBuilder::new(domain, &url)
        .and_then(|b| b.rp_name("Arcavin").build())
        .map_err(|_| UNAVAILABLE)
}

// The caller holds the account row lock through session issuance. Challenge
// state never leaves PostgreSQL and a reset cannot reuse a login challenge.
pub(super) async fn verify(
    tx: &mut Tx<'_>,
    id: Uuid,
    name: &str,
    reset: Option<String>,
    proof: Option<Proof>,
) -> ResultOf<Option<Challenge>> {
    let row=sqlx::query("SELECT otp_seed,otp_step,passkey,recovery_hashes,CASE WHEN challenge_until>clock_timestamp() THEN challenge END AS pending FROM metadata.accounts WHERE principal_id=$1 FOR UPDATE").bind(id).fetch_one(&mut **tx).await?;
    let mut seed: Option<Vec<u8>> = row.try_get("otp_seed")?;
    let mut step: Option<i64> = row.try_get("otp_step")?;
    let mut passkey: Option<Passkey> = row
        .try_get::<Option<Value>, _>("passkey")?
        .map(from_value)
        .transpose()
        .map_err(|_| UNAVAILABLE)?;
    let mut hashes: Vec<String> = row.try_get("recovery_hashes")?;
    let enroll = reset.is_some() || (seed.is_none() && passkey.is_none());
    let Some(proof) = proof else {
        let mut recovery = vec![];
        let mut secret = None;
        let mut pending = Pending {
            reset,
            seed: None,
            recovery: vec![],
            state: None,
        };
        if enroll {
            let (plain, sealed) = setup(id)?;
            secret = Some(plain);
            pending.seed = Some(sealed);
            for _ in 0..8 {
                let code = new_secret()?[4..36].to_owned();
                pending.recovery.push(token_hash(&code));
                recovery.push(code);
            }
        }
        let options = if enroll {
            let (options, state) = relying_party()?
                .start_passkey_registration(id, name, name, None)
                .map_err(|_| UNAVAILABLE)?;
            pending.state = Some(json!(state));
            Some(json!(options.public_key))
        } else if let Some(pk) = passkey {
            let (options, state) = relying_party()?
                .start_passkey_authentication(&[pk])
                .map_err(|_| UNAVAILABLE)?;
            pending.state = Some(json!(state));
            Some(json!(options.public_key))
        } else {
            None
        };
        sqlx::query("UPDATE metadata.accounts SET challenge=$2,challenge_until=clock_timestamp()+interval '5 minutes' WHERE principal_id=$1").bind(id).bind(json!(pending)).execute(&mut **tx).await?;
        return Ok(Some(Challenge {
            enroll,
            secret,
            recovery,
            options,
        }));
    };
    let pending: Pending = from_value(row.try_get::<Option<Value>, _>("pending")?.ok_or(DENIED)?)
        .map_err(|_| DENIED)?;
    if pending.reset != reset || pending.seed.is_some() != enroll {
        return Err(DENIED);
    }
    if enroll {
        hashes = pending.recovery;
        seed = None;
        step = None;
        passkey = None;
    }
    match (proof.code, proof.credential) {
        (Some(code), None) => {
            let digest = token_hash(code.trim());
            if !enroll && hashes.contains(&digest) {
                hashes.retain(|h| h != &digest);
            } else {
                if enroll {
                    seed = pending.seed;
                }
                let counter = check(id, seed.clone().ok_or(DENIED)?, code.trim())?;
                if step.is_some_and(|last| counter <= last) {
                    return Err(DENIED);
                }
                step = Some(counter);
            }
        }
        (None, Some(credential)) => {
            let state = pending.state.ok_or(DENIED)?;
            let rp = relying_party()?;
            match credential {
                Credential::Registration(input)
                    if enroll && input.type_ == "public-key" && !input.raw_id.is_empty() =>
                {
                    passkey = Some(
                        rp.finish_passkey_registration(
                            &input,
                            &from_value(state).map_err(|_| DENIED)?,
                        )
                        .map_err(|_| DENIED)?,
                    );
                }
                Credential::Authentication(input)
                    if !enroll && input.type_ == "public-key" && !input.raw_id.is_empty() =>
                {
                    let result = rp
                        .finish_passkey_authentication(
                            &input,
                            &from_value(state).map_err(|_| DENIED)?,
                        )
                        .map_err(|_| DENIED)?;
                    passkey
                        .as_mut()
                        .ok_or(DENIED)?
                        .update_credential(&result)
                        .ok_or(DENIED)?;
                }
                _ => return Err(DENIED),
            }
        }
        _ => return Err(DENIED),
    }
    sqlx::query("UPDATE metadata.accounts SET otp_seed=$2,otp_step=$3,passkey=$4,recovery_hashes=$5,challenge=NULL,challenge_until=NULL WHERE principal_id=$1").bind(id).bind(seed).bind(step).bind(passkey.map(|p|json!(p))).bind(hashes).execute(&mut **tx).await?;
    Ok(None)
}
