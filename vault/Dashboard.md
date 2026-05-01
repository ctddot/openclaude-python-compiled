---
type: dashboard
tags:
  - dashboard
---

# BOL Intelligence Dashboard

> Last updated: *auto-generated*

## Quick Stats

```dataview
TABLE length(rows) as "Count"
FROM "BOLs"
WHERE type = "bol"
GROUP BY true
```

## Recent Shipments

```dataview
TABLE date, shipper, consignee, total_weight_kg as "Weight (KG)", origin, destination
FROM "BOLs"
WHERE type = "bol"
SORT date DESC
LIMIT 20
```

## Top Shippers

```dataview
TABLE bol_count as "Shipments", total_weight_kg as "Weight (KG)", country
FROM "Companies"
WHERE type = "company" AND contains(roles, "shipper")
SORT bol_count DESC
LIMIT 10
```

## Top Consignees

```dataview
TABLE bol_count as "Shipments", total_weight_kg as "Weight (KG)", country
FROM "Companies"
WHERE type = "company" AND contains(roles, "consignee")
SORT bol_count DESC
LIMIT 10
```

## Busiest Routes

```dataview
TABLE bol_count as "Shipments", total_weight_kg as "Weight (KG)"
FROM "Routes"
WHERE type = "route"
SORT bol_count DESC
LIMIT 10
```

## Risk Alerts

```dataview
TABLE date, shipper, consignee, origin, destination
FROM "BOLs"
WHERE type = "bol" AND length(risk_flags) > 0
SORT date DESC
LIMIT 10
```

---
*Powered by [Obsidian-Gemini BOL Pipeline](https://github.com/ctddot/openclaude-python-compiled)*
