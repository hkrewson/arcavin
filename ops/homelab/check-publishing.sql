-- Fail the rehearsal if restoration or a later worker changes a delivery fence.
DO $$
BEGIN
 IF (SELECT count(*) FROM metadata.destinations WHERE NOT advertised AND NOT allow_insert
     AND NOT allow_update AND version=2) <> 4
 OR EXISTS (SELECT FROM metadata.destinations WHERE advertised OR allow_insert OR allow_update)
 OR (SELECT count(*) FROM metadata.publish_controls WHERE paused AND revision=2) <> 4
 OR EXISTS (SELECT FROM metadata.publish_previews)
 OR (SELECT count(*) FROM metadata.publish_mappings WHERE active AND version=1) <> 4
 OR (SELECT count(*) FROM metadata.publish_deliveries) <> 4
 OR (SELECT count(*)
     FROM metadata.publish_deliveries d
     JOIN metadata.destinations t ON t.id=d.destination_id
     JOIN metadata.publish_reviews r ON r.destination_id=t.id AND r.preview_id=d.preview_id
     JOIN metadata.publish_controls c ON c.workspace_id=d.workspace_id AND c.relation_digest=d.relation_digest
     WHERE r.decision='approved' AND r.digest=d.digest AND c.paused
       AND d.finished_at IS NOT NULL AND d.check_token IS NULL AND d.check_until IS NULL
       AND CASE t.alias
         WHEN 'queued' THEN d.state='cancelled' AND d.issued_at IS NULL
         WHEN 'issued' THEN t.offer->>'connector'='mysql' AND d.state='unknown' AND d.resolution IS NULL AND d.evidence->'keys'='["A"]'
         WHEN 'unknown' THEN t.offer->>'connector'='sqlite' AND d.state='unknown' AND d.resolution='unavailable' AND d.evidence->'keys'='["A"]'
         WHEN 'verified' THEN d.state='verified' AND d.resolution IS NULL
       END) <> 4 THEN
   RAISE EXCEPTION 'Outbound publication quarantine or history check failed';
 END IF;
END $$;
