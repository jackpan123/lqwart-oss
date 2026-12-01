UPDATE model_price
   SET effective_at = to_timestamp(1786838400)
 WHERE id = 'pv-vtool-wan-ref2v'
   AND effective_at > now();
