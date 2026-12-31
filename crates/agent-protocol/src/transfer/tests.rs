use super::*;

fn plan() -> Plan {
    Plan {
        connector: Connector::Postgresql,
        table: TableRef {
            schema: "public".into(),
            table: "items".into(),
        },
        columns: vec![
            Column {
                name: "id".into(),
                data_type: "int4".into(),
                primary_key: true,
                nullable: false,
            },
            Column {
                name: "label".into(),
                data_type: "text".into(),
                primary_key: false,
                nullable: true,
            },
        ],
        incremental: true,
    }
}

fn frame(message: Message) -> Frame {
    Frame {
        version: VERSION,
        run_id: Uuid::from_u128(1),
        attempt_id: Uuid::from_u128(2),
        lease_token: Uuid::from_u128(3),
        message,
    }
}

fn row(id: &str, label: &str) -> Row {
    Row::from([
        ("id".into(), Some(id.into())),
        ("label".into(), Some(label.into())),
    ])
}

fn batch(rows: Vec<Row>) -> Frame {
    frame(Message::Batch {
        sequence: 0,
        rows,
        unchanged: vec![],
    })
}

#[test]
fn legacy_poll_and_explicit_negotiation() {
    let old: PollResponse = serde_json::from_str(r#"{"task":null}"#).unwrap();
    assert_eq!(old.transfer, None);
    assert_eq!(serde_json::to_string(&old).unwrap(), r#"{"task":null}"#);
    assert_eq!(negotiate(1), Reply::ContractV1);
    assert_eq!(negotiate(2), Reply::UnsupportedVersion);
    let mut newer = frame(Message::Ack { sequence: 0 });
    newer.version += 1;
    assert_eq!(
        newer.encode(&plan()).unwrap_err(),
        Error::UnsupportedVersion
    );
    assert_eq!(
        Frame::decode(&serde_json::to_vec(&newer).unwrap(), &plan()).unwrap_err(),
        Error::UnsupportedVersion
    );
}

#[test]
fn round_trip_both_directions() {
    let plan = plan();
    for message in [
        Message::Open { plan: plan.clone() },
        Message::Checkpoint {
            sequence: 0,
            known: BTreeMap::from([(integer_key("1").unwrap(), "a".repeat(64))]),
            last: true,
        },
        Message::Begin {
            plan: plan.clone(),
            source_snapshot: "snapshot".into(),
            captured_at: chrono::Utc::now(),
        },
        Message::Batch {
            sequence: 0,
            rows: vec![row("2", "")],
            unchanged: vec![integer_key("1").unwrap()],
        },
        Message::Ack { sequence: 0 },
        Message::Finish {
            batches: 1,
            rows: 2,
            row_bytes: 64,
        },
        Message::Abort {
            code: ConnectorError::QueryTimeout,
        },
    ] {
        let wire = frame(message).encode(&plan).unwrap();
        assert_eq!(
            Frame::decode(&wire, &plan).unwrap().encode(&plan).unwrap(),
            wire
        );
    }
}

#[test]
fn envelope_and_escaped_values_count_toward_the_byte_limit() {
    let plan = plan();
    let rows: Vec<_> = (1..=128)
        .map(|i| row(&i.to_string(), &"x".repeat(4096)))
        .collect();
    let mut msg = batch(rows);
    let excess = serde_json::to_vec(&msg).unwrap().len() - MAX_RESULT_BYTES;
    let Message::Batch { rows, .. } = &mut msg.message else {
        unreachable!()
    };
    rows[0].insert("label".into(), Some("x".repeat(4096 - excess)));
    let mut wire = msg.encode(&plan).unwrap();
    assert_eq!(wire.len(), MAX_RESULT_BYTES);
    Frame::decode(&wire, &plan).unwrap();
    wire.push(b' ');
    assert_eq!(Frame::decode(&wire, &plan).unwrap_err(), Error::TooLarge);
    let Message::Batch { rows, .. } = &mut msg.message else {
        unreachable!()
    };
    rows[0].insert(
        "label".into(),
        Some(format!("{}\n", "x".repeat(4095 - excess))),
    );
    assert_eq!(
        serde_json::to_vec(&msg).unwrap().len(),
        MAX_RESULT_BYTES + 1
    );
    assert_eq!(msg.encode(&plan).unwrap_err(), Error::TooLarge);
}

#[test]
fn checkpoints_and_unchanged_lists_are_paged() {
    let plan = plan();
    let ids: Vec<_> = (0..MAX_ROWS)
        .map(|n| integer_key(&n.to_string()).unwrap())
        .collect();
    let checkpoint = |ids: &[Uuid]| {
        frame(Message::Checkpoint {
            sequence: 0,
            last: false,
            known: ids.iter().map(|id| (*id, "a".repeat(64))).collect(),
        })
    };
    let same = |ids: &[Uuid]| {
        frame(Message::Batch {
            sequence: 0,
            rows: vec![],
            unchanged: ids.to_vec(),
        })
    };
    let oversized = serde_json::to_vec(&checkpoint(&ids)).unwrap();
    assert_eq!(
        Frame::decode(&oversized, &plan).unwrap_err(),
        Error::TooLarge
    );
    for page in ids.chunks(MAX_SNAPSHOT_ROWS) {
        for msg in [checkpoint(page), same(page)] {
            Frame::decode(&msg.encode(&plan).unwrap(), &plan).unwrap();
        }
    }
    let full = Plan {
        incremental: false,
        ..plan.clone()
    };
    for msg in [checkpoint(&ids), same(&ids)] {
        assert!(msg.encode(&plan).is_err());
    }
    for msg in [checkpoint(&ids[..1]), same(&ids[..1])] {
        assert!(msg.encode(&full).is_err());
    }
}

#[test]
fn projection_key_cell_and_completion_bounds() {
    let plan = plan();
    for r in [
        row("01", ""),
        row("2147483648", ""),
        row("1", &"é".repeat(2049)),
        Row::new(),
    ] {
        assert_eq!(
            batch(vec![r]).encode(&plan).unwrap_err(),
            Error::InvalidFrame
        );
    }
    let mut different = plan.clone();
    different.columns[1].name = "other".into();
    assert!(
        frame(Message::Open { plan: different })
            .encode(&plan)
            .is_err()
    );
    let finish = |batches, rows, row_bytes| {
        frame(Message::Finish {
            batches,
            rows,
            row_bytes,
        })
        .encode(&plan)
    };
    assert!(finish(0, 0, 2).is_ok());
    assert!(finish(11, MAX_ROWS, MAX_ROW_BYTES).is_ok());
    assert!(finish(10, MAX_ROWS, MAX_ROW_BYTES).is_err());
    assert!(finish(11, MAX_ROWS + 1, MAX_ROW_BYTES).is_err());
    assert!(finish(11, MAX_ROWS, MAX_ROW_BYTES + 1).is_err());
}

#[test]
fn first_full_import_binds_columns_at_begin() {
    let mut unknown = plan();
    unknown.incremental = false;
    unknown.columns.clear();
    let open = frame(Message::Open {
        plan: unknown.clone(),
    });
    let bytes = open.encode(&unknown).unwrap();
    Frame::decode(&bytes, &unknown).unwrap();
    assert!(
        frame(Message::Abort {
            code: ConnectorError::UnsupportedSchema
        })
        .encode(&unknown)
        .is_ok()
    );
    assert!(batch(vec![row("1", "x")]).encode(&unknown).is_err());
    assert!(
        frame(Message::Begin {
            plan: unknown.clone(),
            source_snapshot: "marker".into(),
            captured_at: chrono::Utc::now()
        })
        .encode(&unknown)
        .is_err()
    );
    for connector in [Connector::Mysql, Connector::Sqlite] {
        let other = Plan {
            connector,
            ..unknown.clone()
        };
        assert!(
            frame(Message::Open {
                plan: other.clone()
            })
            .encode(&other)
            .is_ok()
        );
    }
    unknown.incremental = true;
    assert!(
        frame(Message::Open {
            plan: unknown.clone()
        })
        .encode(&unknown)
        .is_err()
    );
}
