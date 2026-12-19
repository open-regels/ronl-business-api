# Version numbers of published rules on the public site (#570)

Approved 2026-12-19.

## Why

A visitor of `/regels/:slug` cannot see which version of the rules the page shows, or that
earlier versions exist. The CPSV Editor publishes this since open-regels/ttl-editor#339, and
`RONL` already holds `2026.2` (current) and `2026.1` (example) for "Prognose
inkomstenbelasting 2026 voor AOW-gerechtigden".

## Design

- **Backend.** One extra SPARQL query reads the versions. Each catalogue service gets an
  optional `versies`, and the regel item copies it:
  `{ nummer, huidig, datum, toelichting, voorbeeld }[]`. A service without versions has no field.
- **Failure.** The catalogue queries run as one group, and one rejection empties the catalogue.
  The versions query therefore handles its own error: it logs a warning and the field is absent.
- **Order.** Current version first, the rest newest to oldest along `dcat:previousVersion`.
  Dates cannot order the list: the two published versions have the same one.
- **Detail page.** Under the title: version number, date, and the sentence that the rules,
  concepts and DMN file belong to this version. After the concepts: a "Versies" table with
  number, date and what changed. The current version and an example are marked in text. One
  version can be both, because the editor makes the last published version the current one.
- **Services tab.** The current version number per service.
- **Prerendered pages.** The same version line and table, in Dutch like the rest of the prerender.
- **Contract.** OpenAPI schema with an example. Dutch and English interface texts.

## Not included

- Deployment ids and decision keys in the public API.
- The rules of an earlier version: the graph holds only its record.
- The caseworker portal's own rule catalogue.

## Approaches

1. **On the catalogue service, copied to the regel item (chosen).** Serves both pages from
   requests they already make.
2. A separate versions endpoint: a second request and loading state for a few rows.
3. Only on regel items: the services tab reads the catalogue and would not get the number.
