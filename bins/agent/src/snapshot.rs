use super::*;
use transfer::{Assignment, Frame, Message};

// Only one frame can be outstanding. Retry the same bytes on a lost response.
async fn deliver(
    client: &reqwest::Client,
    url: &str,
    open: &Frame,
    bytes: Vec<u8>,
    sequence: Option<u32>,
) -> Result<(), ()> {
    let reply = exchange(client, url, &bytes).await?;
    match (sequence, reply) {
        (None, None) => Ok(()),
        (Some(expected), Some(ack))
            if ack.version == open.version
                && ack.run_id == open.run_id
                && ack.attempt_id == open.attempt_id
                && ack.lease_token == open.lease_token
                && matches!(ack.message,Message::Ack{sequence} if sequence==expected) =>
        {
            Ok(())
        }
        _ => Err(()),
    }
}
async fn exchange(client: &reqwest::Client, url: &str, bytes: &[u8]) -> Result<Option<Frame>, ()> {
    for _ in 0..2 {
        let request = client
            .post(url)
            .header("content-type", "application/json")
            .body(bytes.to_vec());
        let Ok(reply) = receive::<Option<Frame>>(request, MAX_RESULT_BYTES).await else {
            continue;
        };
        return Ok(reply);
    }
    Err(())
}

// Confirm each page before asking for another. Only the final acknowledgement
// can return an empty response. Repeating the request retrieves the same page.
async fn checkpoint(
    client: &reqwest::Client,
    url: &str,
    open: &Frame,
    plan: &transfer::Plan,
) -> Result<transfer::Checkpoint, ()> {
    let mut known = transfer::Checkpoint::new();
    if !plan.incremental {
        return Ok(known);
    }
    let mut bytes = open.encode(plan).map_err(|_| ())?;
    let mut sequence = 0;
    let mut complete = false;
    loop {
        let reply = exchange(client, url, &bytes).await?;
        if complete {
            return if reply.is_none() { Ok(known) } else { Err(()) };
        }
        let page = reply.ok_or(())?;
        page.encode(plan).map_err(|_| ())?;
        if page.version != open.version
            || page.run_id != open.run_id
            || page.attempt_id != open.attempt_id
            || page.lease_token != open.lease_token
        {
            return Err(());
        }
        let Message::Checkpoint {
            sequence: index,
            known: entries,
            last,
        } = page.message
        else {
            return Err(());
        };
        if index != sequence
            || known.len() + entries.len() > transfer::MAX_ROWS
            || (!last && entries.len() != MAX_SNAPSHOT_ROWS)
            || known
                .keys()
                .next_back()
                .zip(entries.keys().next())
                .is_some_and(|(a, b)| a >= b)
        {
            return Err(());
        }
        known.extend(entries);
        bytes = Frame {
            message: Message::Ack { sequence },
            ..*open
        }
        .encode(plan)
        .map_err(|_| ())?;
        sequence += 1;
        complete = last;
    }
}

pub async fn execute(
    client: &reqwest::Client,
    url: &str,
    source: Option<&SourceConfig>,
    task: Assignment,
) {
    let open = &task.open;
    let Message::Open { plan } = &open.message else {
        return;
    };
    let capture = match source.filter(|s| s.permits_transfer(&task)) {
        Some(source) => {
            let Ok(known) = checkpoint(client, url, open, plan).await else {
                return;
            };
            arcavin_connectors::snapshot::capture(source, &task, &known).await
        }
        None => Err(ConnectorError::SourceDenied),
    };
    let capture = match capture {
        Ok(capture) => capture,
        Err(code) => {
            let abort = Frame {
                message: Message::Abort { code },
                ..*open
            };
            if let Ok(bytes) = abort.encode(plan) {
                let _ = deliver(client, url, open, bytes, None).await;
            }
            return;
        }
    };
    let send = async {
        deliver(client, url, open, capture.begin, None).await?;
        for (i, bytes) in capture.batches.into_iter().enumerate() {
            deliver(client, url, open, bytes, Some(i as u32)).await?;
        }
        deliver(client, url, open, capture.finish, None).await
    };
    // Missing acknowledgements leave the commit outcome unknown. The gateway
    // can still publish a verified Finish or replace an idle incomplete attempt.
    if !matches!(
        tokio::time::timeout(Duration::from_secs(u64::from(transfer::MAX_SECONDS)), send).await,
        Ok(Ok(()))
    ) {
        tracing::warn!(
            "Snapshot delivery unconfirmed. Waiting for the server to reconcile the run."
        );
    }
}
